#!/usr/bin/env node
import { Command } from "commander";
import { readFile, stat, writeFile } from "node:fs/promises";
import { extname, resolve } from "node:path";
import {
  findConfigFile,
  loadConfigFile,
  DEFAULT_CONFIG_FILE_NAME
} from "./config/load.js";
import { parseConfig } from "./config/config.js";
import { importJsonFile, importJsonValue } from "./capture/json/importer.js";
import { importHarValue } from "./capture/har/importer.js";
import { createFixtureFile } from "./capture/json/exporter.js";
import { compareExchanges } from "./compare/compare.js";
import { FixtureCollection } from "./fixtures/collection.js";
import type { CapturedExchange } from "./types/exchange.js";
import { FIXTURE_FILE_FORMAT } from "./types/fixtures.js";
import type { CaptureImportResult, FixtureFileMetadata } from "./types/fixtures.js";
import {
  CaptureError,
  ConfigurationError,
  ExportError,
  LimitExceededError,
  ReproKitError
} from "./errors/index.js";
import {
  sanitize,
  sanitizeExchanges,
  type SanitizeExchangeOptions,
  type SanitizeOptions
} from "./sanitizer/sanitize.js";
import { writeFileAtomic } from "./util/atomic-write.js";

const CLI_VERSION = "0.1.0";

function stripBom(contents: string): string {
  return contents.charCodeAt(0) === 0xfeff ? contents.slice(1) : contents;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Detect fixture input without trying to validate it here. */
function looksLikeFixture(value: unknown): boolean {
  if (isRecord(value)) {
    if (value["format"] === FIXTURE_FILE_FORMAT) return true;
    return isRecord(value["request"]) && isRecord(value["response"]);
  }
  if (Array.isArray(value) && value.length > 0) {
    return value.every(
      (item) => isRecord(item) && isRecord(item["request"]) && isRecord(item["response"])
    );
  }
  return false;
}

function samePath(first: string, second: string): boolean {
  return process.platform === "win32"
    ? first.toLowerCase() === second.toLowerCase()
    : first === second;
}

async function loadConfig(configPathOption: string | undefined) {
  const configPath =
    configPathOption === undefined
      ? await findConfigFile()
      : resolve(configPathOption);
  return configPath === undefined ? parseConfig() : loadConfigFile(configPath);
}

async function readJsonInput(source: string, maxImportBytes: number): Promise<unknown> {
  let fileSize: number;
  try {
    const info = await stat(source);
    if (!info.isFile()) {
      throw new CaptureError(`Input path is not a file: ${source}`, {
        code: "INPUT_NOT_A_FILE",
        details: { path: source }
      });
    }
    fileSize = info.size;
  } catch (error) {
    if (error instanceof CaptureError) throw error;
    throw new CaptureError(`Could not access input file: ${source}`, {
      cause: error,
      code: "INPUT_UNREADABLE",
      details: { path: source }
    });
  }

  if (fileSize > maxImportBytes) {
    throw new LimitExceededError(
      `Input file is ${fileSize} bytes, exceeding the limit of ${maxImportBytes} bytes.`,
      {
        details: {
          path: source,
          found: fileSize,
          limit: maxImportBytes,
          setting: "limits.maxImportBytes"
        }
      }
    );
  }

  let raw: string;
  try {
    raw = await readFile(source, "utf8");
  } catch (error) {
    throw new CaptureError(`Could not read input file: ${source}`, {
      cause: error,
      code: "INPUT_UNREADABLE",
      details: { path: source }
    });
  }

  try {
    return JSON.parse(stripBom(raw));
  } catch (error) {
    const detail = error instanceof Error ? error.message : "unknown parse error";
    throw new CaptureError(`Invalid JSON in input file ${source}: ${detail}`, {
      code: "INVALID_JSON",
      details: { path: source }
    });
  }
}

function looksLikeHar(value: unknown): boolean {
  if (!isRecord(value)) return false;
  const log = value["log"];
  return isRecord(log) && Array.isArray(log["entries"]);
}

async function importAnyFile(
  source: string,
  config: ReturnType<typeof parseConfig>
): Promise<CaptureImportResult> {
  const parsed = await readJsonInput(source, config.limits.maxImportBytes);
  if (looksLikeHar(parsed)) {
    const result = importHarValue(parsed, {
      maxExchanges: config.limits.maxExchangesPerImport,
      maxBodyBytes: config.limits.maxBodyBytes
    });
    return { ...result, sourcePath: source };
  }
  const result = importJsonValue(parsed, {
    maxExchanges: config.limits.maxExchangesPerImport
  });
  return { ...result, sourcePath: source };
}

function printWarnings(warnings: readonly { message: string }[]): void {
  for (const warning of warnings) {
    console.warn(`Warning: ${warning.message}`);
  }
}

const program = new Command();

program
  .name("reprokit")
  .description("Capture, sanitize, and reproduce API fixtures.")
  .version(CLI_VERSION)
  .showHelpAfterError();

program
  .command("init")
  .description("Create a starter reprokit.config.json configuration.")
  .action(async () => {
    const existing = await findConfigFile();
    if (existing !== undefined) {
      throw new ConfigurationError(
        `A ReproKit config already exists at ${existing}. Remove it first or edit it in place.`
      );
    }

    const path = resolve(DEFAULT_CONFIG_FILE_NAME);
    const contents = `${JSON.stringify(
      {
        output: "./fixtures",
        sanitization: {
          enabled: true,
          deterministic: true,
          fields: {
            email: "email",
            phone: "phone",
            password: "remove",
            accessToken: "remove",
            refreshToken: "remove"
          },
          headers: {},
          query: {},
          cookies: "token"
        }
      },
      null,
      2
    )}\n`;

    try {
      await writeFile(path, contents, { encoding: "utf8", flag: "wx" });
    } catch (error) {
      throw new ConfigurationError(
        `Could not create ${path}. It may already exist or the directory may not be writable.`,
        { cause: error }
      );
    }

    console.log(`Created ${path}`);
    console.log(
      "Set REPROKIT_SANITIZATION_SECRET or sanitization.secret from a secret manager before sanitizing. Never commit the secret."
    );
  });

program
  .command("sanitize <input>")
  .description("Sanitize a JSON file and write a sibling .sanitized.json file.")
  .option("-o, --output <path>", "Output file path")
  .option("-c, --config <path>", "Configuration file path")
  .option(
    "--secret <secret>",
    "Deterministic sanitization secret. Prefer REPROKIT_SANITIZATION_SECRET to avoid shell history."
  )
  .action(
    async (
      input: string,
      options: { output?: string; config?: string; secret?: string }
    ) => {
      const source = resolve(input);

      const configPath =
        options.config === undefined
          ? await findConfigFile()
          : resolve(options.config);
      const config =
        configPath === undefined
          ? parseConfig()
          : await loadConfigFile(configPath);

      if (!config.sanitization.enabled) {
        throw new ConfigurationError(
          "Sanitization is disabled in configuration. Refusing to write a file that appears sanitized."
        );
      }

      const secret =
        options.secret ??
        process.env["REPROKIT_SANITIZATION_SECRET"] ??
        config.sanitization.secret;

      let fileSize: number;
      try {
        const info = await stat(source);
        if (!info.isFile()) {
          throw new CaptureError(`Input path is not a file: ${source}`, {
            code: "INPUT_NOT_A_FILE",
            details: { path: source }
          });
        }
        fileSize = info.size;
      } catch (error) {
        if (error instanceof CaptureError) throw error;
        throw new CaptureError(`Could not access input file: ${source}`, {
          cause: error,
          code: "INPUT_UNREADABLE",
          details: { path: source }
        });
      }

      if (fileSize > config.limits.maxImportBytes) {
        throw new LimitExceededError(
          `Input file is ${fileSize} bytes, exceeding the limit of ${config.limits.maxImportBytes} bytes.`,
          {
            details: {
              path: source,
              found: fileSize,
              limit: config.limits.maxImportBytes,
              setting: "limits.maxImportBytes"
            }
          }
        );
      }

      let raw: string;
      try {
        raw = await readFile(source, "utf8");
      } catch (error) {
        throw new CaptureError(`Could not read input file: ${source}`, {
          cause: error,
          code: "INPUT_UNREADABLE",
          details: { path: source }
        });
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(stripBom(raw));
      } catch (error) {
        const detail = error instanceof Error ? error.message : "unknown parse error";
        throw new CaptureError(
          `Invalid JSON in input file ${source}: ${detail}`,
          { code: "INVALID_JSON", details: { path: source } }
        );
      }

      const sanitizeOptions: SanitizeOptions = {
        deterministic: config.sanitization.deterministic,
        fields: config.sanitization.fields,
        ...(secret === undefined ? {} : { secret })
      };

      let serialized: string;
      let report: ReturnType<typeof sanitize>["report"];
      let importWarnings: { message: string }[] = [];

      if (looksLikeHar(parsed)) {
        const exchangeOptions: SanitizeExchangeOptions = {
          ...sanitizeOptions,
          headers: config.sanitization.headers,
          query: config.sanitization.query,
          cookies: config.sanitization.cookies
        };
        const imported = importHarValue(parsed, {
          maxExchanges: config.limits.maxExchangesPerImport,
          maxBodyBytes: config.limits.maxBodyBytes
        });
        importWarnings = imported.warnings;

        const result = sanitizeExchanges(imported.exchanges, exchangeOptions);
        report = result.report;
        const file = createFixtureFile(result.data as CapturedExchange[]);
        serialized = `${JSON.stringify(file, null, 2)}\n`;
      } else if (looksLikeFixture(parsed)) {
        const exchangeOptions: SanitizeExchangeOptions = {
          ...sanitizeOptions,
          headers: config.sanitization.headers,
          query: config.sanitization.query,
          cookies: config.sanitization.cookies
        };
        const imported = importJsonValue(parsed, {
          maxExchanges: config.limits.maxExchangesPerImport
        });
        importWarnings = imported.warnings;

        const result = sanitizeExchanges(imported.exchanges, exchangeOptions);
        report = result.report;

        const metadata = isRecord(parsed) ? parsed["metadata"] : undefined;
        const file = createFixtureFile(
          result.data as CapturedExchange[],
          metadata === undefined
            ? {}
            : { metadata: metadata as FixtureFileMetadata }
        );
        serialized = `${JSON.stringify(file, null, 2)}\n`;
      } else {
        // Never silently treat an unrecognized structured capture format as
        // generic JSON. Only plain JSON values (not fixtures/HAR) go here.
        const result = sanitize(parsed, sanitizeOptions);
        report = result.report;
        serialized = `${JSON.stringify(result.data, null, 2)}\n`;
      }

      const ext = extname(source).toLowerCase();
      const output = resolve(
        options.output ??
          ((ext === ".json" || ext === ".har")
            ? source.slice(0, -ext.length) + ".sanitized.json"
            : `${source}.sanitized.json`)
      );

      if (samePath(output, source)) {
        throw new ConfigurationError(
          `Refusing to overwrite the input file. Choose a different --output path.`
        );
      }

      try {
        await writeFileAtomic(output, serialized);
      } catch (error) {
        throw new ExportError(`Could not write sanitized output: ${output}`, {
          cause: error,
          details: { path: output }
        });
      }

      console.log(`Wrote ${output}`);
      console.log(
        `Scanned ${report.scannedValues} values; transformed ${report.transformedValues}.`
      );
      for (const warning of importWarnings) {
        console.warn(`Warning: ${warning.message}`);
      }
      for (const warning of report.warnings) {
        console.warn(`Warning: ${warning}`);
      }
      for (const item of report.reviewItems) {
        console.warn(`Review ${item.path}: ${item.message}`);
      }
    }
  );

program
  .command("import <input>")
  .description("Import a JSON fixture or HAR file and write a normalized ReproKit fixture envelope.")
  .option("-o, --output <path>", "Output file path")
  .option("-c, --config <path>", "Configuration file path")
  .action(async (input: string, options: { output?: string; config?: string }) => {
    const source = resolve(input);
    const config = await loadConfig(options.config);
    const imported = await importAnyFile(source, config);

    const ext = extname(source).toLowerCase();
    const output = resolve(
      options.output ??
        ((ext === ".json" || ext === ".har")
          ? source.slice(0, -ext.length) + ".normalized.json"
          : `${source}.normalized.json`)
    );
    if (samePath(output, source)) {
      throw new ConfigurationError("Refusing to overwrite the input file. Choose a different --output path.");
    }

    const file = createFixtureFile(imported.exchanges);
    await writeFileAtomic(output, `${JSON.stringify(file, null, 2)}\n`);

    console.log(`Wrote ${output}`);
    console.log(`Imported ${imported.exchanges.length} exchange(s).`);
    printWarnings(imported.warnings);
  });

program
  .command("fixtures <input>")
  .description("List exchanges from a JSON fixture or HAR file.")
  .option("-c, --config <path>", "Configuration file path")
  .option("--method <method>", "Filter by HTTP method")
  .option("--url <url>", "Filter by exact URL")
  .option("--status <status>", "Filter by status code")
  .option("--source <source>", "Filter by source (json|har|proxy)")
  .option("--json", "Print machine-readable JSON")
  .action(async (input: string, options: { config?: string; method?: string; url?: string; status?: string; source?: string; json?: boolean }) => {
    const source = resolve(input);
    const config = await loadConfig(options.config);
    const imported = await importAnyFile(source, config);
    const collection = new FixtureCollection(imported.exchanges);

    const filter: { method?: string; url?: string; status?: number; source?: "json" | "har" | "proxy" } = {};
    if (options.method) filter.method = options.method;
    if (options.url) filter.url = options.url;
    if (options.status) {
      const status = Number(options.status);
      if (!Number.isInteger(status)) {
        throw new ConfigurationError(`Invalid --status value: ${options.status}`);
      }
      filter.status = status;
    }
    if (options.source) {
      if (options.source !== "json" && options.source !== "har" && options.source !== "proxy") {
        throw new ConfigurationError(`Invalid --source value: ${options.source}`);
      }
      filter.source = options.source;
    }

    const exchanges = collection.filter(filter);

    if (options.json) {
      console.log(JSON.stringify(exchanges, null, 2));
      return;
    }

    console.log(`Exchanges: ${exchanges.length}`);
    for (const exchange of exchanges) {
      console.log(`${exchange.id} ${exchange.request.method} ${exchange.request.url} -> ${exchange.response.status} (${exchange.source})`);
    }
    printWarnings(imported.warnings);
  });

program
  .command("compare <expected> <actual>")
  .description("Compare two fixture/JSON/HAR files and report differences.")
  .option("-c, --config <path>", "Configuration file path")
  .option("--ignore <paths>", "Comma-separated dot paths to ignore")
  .option("--match <mode>", "How to pair exchanges: index (default), id, or request")
  .option("--json", "Print machine-readable JSON")
  .action(async (expectedInput: string, actualInput: string, options: { config?: string; ignore?: string; match?: string; json?: boolean }) => {
    const config = await loadConfig(options.config);
    const expected = (await importAnyFile(resolve(expectedInput), config)).exchanges;
    const actual = (await importAnyFile(resolve(actualInput), config)).exchanges;

    const ignorePaths = options.ignore
      ? options.ignore.split(",").map((v) => v.trim()).filter((v) => v.length > 0)
      : undefined;
    const match = options.match ?? "index";
    if (match !== "index" && match !== "id" && match !== "request") {
      throw new ConfigurationError(`Invalid --match value: ${match}. Use index, id, or request.`);
    }

    type CompareResult = { index: number; same: boolean; differences: ReturnType<typeof compareExchanges>["differences"]; expectedId?: string; actualId?: string };
    const results: CompareResult[] = [];

    const pair = (index: number, left: CapturedExchange | undefined, right: CapturedExchange | undefined): void => {
      if (!left || !right) {
        results.push({
          index,
          same: false,
          ...(left?.id ? { expectedId: left.id } : {}),
          ...(right?.id ? { actualId: right.id } : {}),
          differences: [{
            path: "$",
            kind: left ? "removed" : "added",
            ...(left ? { expected: left.id } : {}),
            ...(right ? { actual: right.id } : {})
          }]
        });
        return;
      }
      const compared = compareExchanges(left, right, ignorePaths ? { ignorePaths } : {});
      results.push({
        index,
        same: compared.same,
        expectedId: left.id,
        actualId: right.id,
        differences: compared.differences
      });
    };

    if (match === "index") {
      const max = Math.max(expected.length, actual.length);
      for (let index = 0; index < max; index += 1) {
        pair(index, expected[index], actual[index]);
      }
    } else {
      const keyOf = (exchange: CapturedExchange): string =>
        match === "id"
          ? exchange.id
          : `${exchange.request.method} ${exchange.request.url}`;
      const remaining = new Map<string, CapturedExchange[]>();
      for (const exchange of actual) {
        const key = keyOf(exchange);
        const list = remaining.get(key) ?? [];
        list.push(exchange);
        remaining.set(key, list);
      }
      let index = 0;
      for (const left of expected) {
        const key = keyOf(left);
        const list = remaining.get(key);
        const right = list && list.length > 0 ? list.shift() : undefined;
        pair(index++, left, right);
      }
      for (const list of remaining.values()) {
        for (const right of list) {
          pair(index++, undefined, right);
        }
      }
    }

    const same = results.every((r) => r.same);
    const different = results.filter((r) => !r.same).length;
    if (options.json) {
      console.log(JSON.stringify({
        same,
        match,
        summary: { total: results.length, different, same: results.length - different },
        results
      }, null, 2));
    } else {
      if (same) {
        console.log(`No differences (${results.length} exchange(s) compared, match=${match}).`);
      } else {
        console.log(`Differences found (${different}/${results.length} exchange(s) differ, match=${match}):`);
        for (const result of results) {
          if (result.same) continue;
          const label = result.expectedId ?? result.actualId ?? String(result.index);
          console.log(`- exchange[${result.index}] ${label}`);
          for (const diff of result.differences) {
            console.log(`  ${diff.kind} ${diff.path}`);
          }
        }
        if (match === "index") {
          console.log("Tip: if captures were reordered, try --match id or --match request.");
        }
      }
    }

    if (!same) {
      process.exitCode = 1;
    }
  });

program.parseAsync().catch((error: unknown) => {
  if (error instanceof ReproKitError) {
    console.error(`Error [${error.code}]: ${error.message}`);
  } else {
    console.error(error instanceof Error ? error.message : String(error));
  }
  process.exitCode = 1;
});
