import type { z } from "zod";
import type { ValidationIssue } from "../errors/index.js";

export function zodIssuesToValidationIssues(
  error: z.ZodError
): ValidationIssue[] {
  return error.issues.map((issue) => ({
    path: issue.path.map((segment) => String(segment)),
    message: issue.message,
    code: issue.code
  }));
}

export function formatIssuePath(path: readonly string[]): string {
  if (path.length === 0) return "<root>";

  const maxSegments = 8;
  const shown = path.length > maxSegments ? path.slice(0, maxSegments) : path;
  const formatted = shown
    .map((segment, index) =>
      index === 0 ? segment : /^\d+$/.test(segment) ? `[${segment}]` : `.${segment}`
    )
    .join("");

  return path.length > maxSegments
    ? `${formatted}…(${path.length - maxSegments} more)`
    : formatted;
}

/**
 * Build a concise, actionable message while keeping the full issue list in
 * ValidationError.issues and ValidationError.details.
 */
export function summarizeIssues(
  issues: readonly ValidationIssue[],
  limit = 3
): string {
  const shown = issues.slice(0, limit).map((issue) => {
    const path = formatIssuePath(issue.path);
    return `${path}: ${issue.message}`;
  });
  const remaining = issues.length - shown.length;
  const suffix = remaining > 0 ? `; and ${remaining} more issue(s)` : "";
  return `${shown.join("; ")}${suffix}`;
}
