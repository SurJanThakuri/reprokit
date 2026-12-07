import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import {
  CaptureError,
  ConfigurationError,
  DuplicateFixtureError,
  LimitExceededError,
  ValidationError
} from "../../errors/index.js";
import { parseExchange } from "../../schema/exchange.js";
import {
  fixtureFileEnvelopeSchema,
  FIXTURE_FILE_FORMAT,
  FIXTURE_FILE_VERSION
} from "../../schema/fixture-file.js";
import { zodIssuesToValidationIssues, summarizeIssues } from "../../schema/format.js";
import { DEFAULT_LIMITS } from "../../config/config.js";
import type { CapturedExchange } from "../../types/exchange.js";
import type { CaptureImportResult } from "../../types/fixtures.js";
import { collectImportWarnings } from "../warnings.js";

export interface JsonImportOptions {
  /** Maximum file size in bytes. Defaults to config limits. */
  maxBytes?: number;
  /** Maximum exchange count. Defaults to config limits. */
  maxExchanges?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function positiveInteger(
  value: number | undefined,
  fallback: number,
  name: string
): number {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value <= 0) {
    throw new ConfigurationError(`${name} must be a positive integer.`);
  }
  return value;
}

function stripBom(contents: string): string {
  return contents.charCodeAt(0) === 0xfeff ? contents.slice(1) : contents;
}

function unsupportedShape(): CaptureError {
  return new CaptureError(
    "Unsupported JSON fixture shape. Expected a ReproKit fixture envelope " +
      `({ "format": "${FIXTURE_FILE_FORMAT}", "version": ${FIXTURE_FILE_VERSION}, "exchanges": [...] }), ` +
      "an array of exchanges, or a single exchange object.",
    { code: "UNSUPPORTED_FIXTURE_SHAPE" }
  );
}

function parseEnvelopeExchanges(value: Record<string, unknown>): unknown[] {
  if (!("format" in value)) {
    throw new CaptureError(
      `Fixture envelope is missing the required "format" marker. Expected "${FIXTURE_FILE_FORMAT}".`,
      { code: "MISSING_FIXTURE_FORMAT" }
    );
  }

  if (value.format !== FIXTURE_FILE_FORMAT) {
    const found = typeof value.format === "string" ? value.format : typeof value.format;
    throw new CaptureError(
      `Unsupported fixture format "${found}". Expected "${FIXTURE_FILE_FORMAT}".`,
      { code: "UNSUPPORTED_FIXTURE_FORMAT", details: { found } }
    );
  }

  const parsed = fixtureFileEnvelopeSchema.safeParse(value);
  if (!parsed.success) {
    const issues = zodIssuesToValidationIssues(parsed.error);
    throw new ValidationError(
      `Invalid fixture file envelope: ${summarizeIssues(issues)}`,
      issues
    );
  }

  if (parsed.data.version !== FIXTURE_FILE_VERSION) {
    throw new CaptureError(
      `Unsupported fixture file version ${parsed.data.version}. ` +
        `This build supports version ${FIXTURE_FILE_VERSION}.`,
      {
        code: "UNSUPPORTED_FIXTURE_VERSION",
        details: {
          found: parsed.data.version,
          supported: FIXTURE_FILE_VERSION
        }
      }
    );
  }

  return parsed.data.exchanges;
}

function collectCandidates(value: unknown): {
  candidates: unknown[];
  location: string;
} {
  if (Array.isArray(value)) {
    return { candidates: value, location: "exchanges" };
  }

  if (isRecord(value)) {
    if ("format" in value) {
      return {
        candidates: parseEnvelopeExchanges(value),
        location: "exchanges"
      };
    }

    if ("exchanges" in value) {
      throw new CaptureError(
        `Fixture envelope is missing the required "format" marker. Expected "${FIXTURE_FILE_FORMAT}".`,
        { code: "MISSING_FIXTURE_FORMAT" }
      );
    }

    if ("request" in value || "response" in value) {
      if (!("request" in value && "response" in value)) {
        throw new CaptureError(
          "Incomplete exchange object: both `request` and `response` are required.",
          { code: "INCOMPLETE_EXCHANGE" }
        );
      }
      return { candidates: [value], location: "exchange" };
    }
  }

  throw unsupportedShape();
}

function assertUniqueIds(
  exchanges: readonly CapturedExchange[],
  context: string
): void {
  const seen = new Map<string, number>();
  exchanges.forEach((exchange, index) => {
    const previous = seen.get(exchange.id);
    if (previous !== undefined) {
      throw new DuplicateFixtureError(
        exchange.id,
        `at ${context}[${previous}] and ${context}[${index}]`
      );
    }
    seen.set(exchange.id, index);
  });
}

function importValue(
  value: unknown,
  options: JsonImportOptions,
  sourcePath?: string
): CaptureImportResult {
  const maxExchanges = positiveInteger(
    options.maxExchanges,
    DEFAULT_LIMITS.maxExchangesPerImport,
    "maxExchanges"
  );

  const { candidates, location } = collectCandidates(value);
  if (candidates.length > maxExchanges) {
    throw new LimitExceededError(
      `Fixture import contains ${candidates.length} exchanges, exceeding the limit of ${maxExchanges}.`,
      {
        details: {
          found: candidates.length,
          limit: maxExchanges,
          setting: "limits.maxExchangesPerImport"
        }
      }
    );
  }

  const exchanges = candidates.map((candidate, index) =>
    parseExchange(
      candidate,
      location === "exchange" ? "exchange" : `${location}[${index}]`
    )
  );

  assertUniqueIds(exchanges, location);

  const warnings = exchanges.flatMap(collectImportWarnings);
  if (exchanges.length === 0) {
    warnings.unshift({
      code: "EMPTY_FIXTURE",
      message: "The imported fixture file contains no exchanges."
    });
  }

  const result: CaptureImportResult = { exchanges, warnings };
  if (sourcePath !== undefined) {
    result.sourcePath = sourcePath;
  }
  return result;
}

/** Import already-parsed JSON data from a fixture envelope, array, or exchange. */
export function importJsonValue(
  value: unknown,
  options: JsonImportOptions = {}
): CaptureImportResult {
  return importValue(value, options);
}

/**
 * Read, parse, and validate a JSON fixture file. The file size is checked
 * before reading so an unexpectedly large file is never loaded into memory.
 */
export async function importJsonFile(
  filePath: string,
  options: JsonImportOptions = {}
): Promise<CaptureImportResult> {
  const absolutePath = resolve(filePath);
  const maxBytes = positiveInteger(
    options.maxBytes,
    DEFAULT_LIMITS.maxImportBytes,
    "maxBytes"
  );

  let fileSize: number;
  try {
    const info = await stat(absolutePath);
    if (!info.isFile()) {
      throw new CaptureError(`Import path is not a file: ${absolutePath}`, {
        code: "IMPORT_NOT_A_FILE",
        details: { path: absolutePath }
      });
    }
    fileSize = info.size;
  } catch (error) {
    if (error instanceof CaptureError) throw error;
    throw new CaptureError(`Could not access import file: ${absolutePath}`, {
      cause: error,
      code: "IMPORT_FILE_UNREADABLE",
      details: { path: absolutePath }
    });
  }

  if (fileSize > maxBytes) {
    throw new LimitExceededError(
      `Import file is ${fileSize} bytes, exceeding the limit of ${maxBytes} bytes: ${absolutePath}`,
      {
        details: {
          path: absolutePath,
          found: fileSize,
          limit: maxBytes,
          setting: "limits.maxImportBytes"
        }
      }
    );
  }

  let contents: string;
  try {
    contents = await readFile(absolutePath, "utf8");
  } catch (error) {
    throw new CaptureError(`Could not read import file: ${absolutePath}`, {
      cause: error,
      code: "IMPORT_FILE_UNREADABLE",
      details: { path: absolutePath }
    });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(stripBom(contents));
  } catch (error) {
    const detail = error instanceof Error ? error.message : "unknown parse error";
    throw new CaptureError(
      `Invalid JSON in import file ${absolutePath}: ${detail}`,
      { code: "INVALID_JSON", details: { path: absolutePath } }
    );
  }

  return importValue(parsed, options, absolutePath);
}
