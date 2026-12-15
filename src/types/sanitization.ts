export type SanitizationAction =
  | "email"
  | "phone"
  | "remove"
  | "redact"
  | "token";

export type CookieSanitizationAction = "token" | "redact" | "remove";

export type SanitizationReviewKind =
  | "unclassified-email"
  | "unclassified-phone"
  | "embedded-email"
  | "embedded-phone"
  | "embedded-credential"
  | "sensitive-header"
  | "sensitive-query-parameter"
  | "cookie";

export interface SanitizationReviewItem {
  /** Path relative to the sanitized value. Never contains the value itself. */
  path: string;
  kind: SanitizationReviewKind;
  message: string;
}

export interface SanitizationReport {
  scannedValues: number;
  transformedValues: number;
  /** Key names whose values need manual review. Kept for compatibility. */
  unclassifiedKeys: string[];
  /** Structured, path-aware manual-review items. */
  reviewItems: SanitizationReviewItem[];
  warnings: string[];
}

export interface SanitizationResult<T = unknown> {
  data: T;
  report: SanitizationReport;
}
