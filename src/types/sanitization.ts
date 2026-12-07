export type SanitizationAction = "email" | "phone" | "remove" | "redact";

export interface SanitizationReport {
  scannedValues: number;
  transformedValues: number;
  unclassifiedKeys: string[];
  warnings: string[];
}

export interface SanitizationResult<T = unknown> {
  data: T;
  report: SanitizationReport;
}
