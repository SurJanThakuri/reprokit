import type { CapturedExchange, CaptureSource } from "./exchange.js";

export const FIXTURE_FILE_FORMAT = "reprokit.fixtures";
export const FIXTURE_FILE_VERSION = 1;

export interface FixtureFileMetadata {
  /** Tool that produced the fixture file. Never include secrets here. */
  generator?: string | undefined;
  /** ISO 8601 timestamp, only when the caller explicitly opts in. */
  exportedAt?: string | undefined;
}

/**
 * On-disk envelope for normalized exchanges. The format marker makes imports
 * unambiguous and leaves room for future file versions.
 */
export interface FixtureFile {
  format: typeof FIXTURE_FILE_FORMAT;
  version: typeof FIXTURE_FILE_VERSION;
  metadata?: FixtureFileMetadata | undefined;
  exchanges: CapturedExchange[];
}

export type ImportWarningCode =
  | "EMPTY_FIXTURE"
  | "SENSITIVE_HEADERS"
  | "SENSITIVE_URL_PARAMETERS"
  | "BODY_OMITTED"
  | "INVALID_BODY"
  | "DUPLICATE_ENTRY_SKIPPED";

export interface ImportWarning {
  code: ImportWarningCode;
  message: string;
  exchangeId?: string | undefined;
}

export interface CaptureImportResult {
  exchanges: CapturedExchange[];
  warnings: ImportWarning[];
  /** Absolute path of the imported file, when the import came from disk. */
  sourcePath?: string | undefined;
}

export interface FixtureFilter {
  /** Case-insensitive method match. */
  method?: string | readonly string[];
  /** Exact URL match, or a regular expression tested against the full URL. */
  url?: string | RegExp;
  status?: number | readonly number[];
  source?: CaptureSource | readonly CaptureSource[];
}
