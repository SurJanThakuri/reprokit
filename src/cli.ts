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
import {
  CaptureError,
  ConfigurationError,
  ExportError,
  LimitExceededError,
  ReproKitError
} from "./errors/index.js";
import { sanitize } from "./sanitizer/sanitize.js";
import { writeFileAtomic } from "./util/atomic-write.js";

const CLI_VERSION = "0.1.0";

function stripBom(contents: string): string {
  return contents.charCodeAt(0) === 0xfeff ? contents.slice(1) : contents;
}

function samePath(first: string, second: string): boolean {
  return process.platform === "win32"
    ? first.toLowerCase() === second.toLowerCase()
    : first === second;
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
          }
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

      const result = sanitize(parsed, {
        deterministic: config.sanitization.deterministic,
        fields: config.sanitization.fields,
        ...(secret === undefined ? {} : { secret })
      });

      const output = resolve(
        options.output ??
          (extname(source).toLowerCase() === ".json"
            ? source.slice(0, -5) + ".sanitized.json"
            : `${source}.sanitized.json`)
      );

      if (samePath(output, source)) {
        throw new ConfigurationError(
          `Refusing to overwrite the input file. Choose a different --output path.`
        );
      }

      try {
        await writeFileAtomic(output, `${JSON.stringify(result.data, null, 2)}\n`);
      } catch (error) {
        throw new ExportError(`Could not write sanitized output: ${output}`, {
          cause: error,
          details: { path: output }
        });
      }

      console.log(`Wrote ${output}`);
      console.log(
        `Scanned ${result.report.scannedValues} values; transformed ${result.report.transformedValues}.`
      );
      for (const warning of result.report.warnings) {
        console.warn(`Warning: ${warning}`);
      }
    }
  );

program.parseAsync().catch((error: unknown) => {
  if (error instanceof ReproKitError) {
    console.error(`Error [${error.code}]: ${error.message}`);
  } else {
    console.error(error instanceof Error ? error.message : String(error));
  }
  process.exitCode = 1;
});
