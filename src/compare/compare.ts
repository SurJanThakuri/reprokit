import type { CapturedExchange } from "../types/exchange.js";

export type DifferenceKind = "added" | "removed" | "changed" | "type-changed";

export interface Difference {
  path: string;
  kind: DifferenceKind;
  expected?: unknown;
  actual?: unknown;
}

export interface CompareOptions {
  /**
   * Dot/bracket paths to ignore, e.g. "timestamp", "response.durationMs",
   * "response.headers.date". Supports "*" as a single-segment wildcard.
   */
  ignorePaths?: readonly string[];
  /** Ignore header names case-insensitively under *.headers.* paths. */
  ignoreHeaderNames?: readonly string[];
}

export interface ComparisonResult {
  same: boolean;
  differences: Difference[];
}

function escapeSegment(segment: string): string {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(segment)
    ? `.${segment}`
    : `[${JSON.stringify(segment)}]`;
}

function joinPath(base: string, segment: string | number): string {
  if (typeof segment === "number") return `${base}[${segment}]`;
  if (base === "$") return `$${escapeSegment(segment)}`;
  return `${base}${escapeSegment(segment)}`;
}

function pathToString(path: string): string {
  return path.startsWith("$.") ? path.slice(2) : path === "$" ? "$" : path;
}

function wildcardToRegExp(pattern: string): RegExp {
  const normalized = pattern.startsWith("$.") ? pattern.slice(2) : pattern;
  const parts = normalized.split(".").map((part) => {
    if (part === "*") return "[^.\\[\\]]+";
    return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  });
  return new RegExp(`^${parts.join("\\.")}$`);
}

/**
 * Header names are usually not valid identifiers, so `joinPath` renders them as
 * `headers["x-request-id"]`. Flatten those quoted segments back to dotted form
 * before matching configured header names.
 */
function normalizeHeaderPath(path: string): string {
  return path.replace(/\["([^"\\]+)"\]/g, ".$1");
}

function isIgnored(path: string, options: Required<Pick<CompareOptions, "ignorePaths" | "ignoreHeaderNames">>): boolean {
  const plain = pathToString(path);
  for (const pattern of options.ignorePaths) {
    const normalized = pattern.startsWith("$.") ? pattern.slice(2) : pattern;
    if (normalized === plain) return true;
    if (normalized.includes("*")) {
      if (wildcardToRegExp(normalized).test(plain)) return true;
    }
  }

  // Ignore configured header names at any headers object.
  const headerPath = normalizeHeaderPath(plain).toLowerCase();
  for (const name of options.ignoreHeaderNames) {
    const lower = name.toLowerCase();
    if (
      headerPath === `request.headers.${lower}` ||
      headerPath === `response.headers.${lower}` ||
      headerPath.endsWith(`.headers.${lower}`)
    ) {
      return true;
    }
  }

  return false;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function diffValues(
  expected: unknown,
  actual: unknown,
  path: string,
  options: Required<Pick<CompareOptions, "ignorePaths" | "ignoreHeaderNames">>,
  differences: Difference[]
): void {
  if (isIgnored(path, options)) return;

  if (Object.is(expected, actual)) return;

  const expectedIsArray = Array.isArray(expected);
  const actualIsArray = Array.isArray(actual);
  if (expectedIsArray || actualIsArray) {
    if (!expectedIsArray || !actualIsArray) {
      differences.push({ path: pathToString(path), kind: "type-changed", expected, actual });
      return;
    }
    const max = Math.max(expected.length, actual.length);
    for (let index = 0; index < max; index += 1) {
      const childPath = joinPath(path, index);
      if (index >= expected.length) {
        differences.push({ path: pathToString(childPath), kind: "added", actual: actual[index] });
      } else if (index >= actual.length) {
        differences.push({ path: pathToString(childPath), kind: "removed", expected: expected[index] });
      } else {
        diffValues(expected[index], actual[index], childPath, options, differences);
      }
    }
    return;
  }

  const expectedIsObject = isObject(expected);
  const actualIsObject = isObject(actual);
  if (expectedIsObject || actualIsObject) {
    if (!expectedIsObject || !actualIsObject) {
      differences.push({ path: pathToString(path), kind: "type-changed", expected, actual });
      return;
    }

    const keys = new Set([...Object.keys(expected), ...Object.keys(actual)]);
    for (const key of [...keys].sort()) {
      const childPath = joinPath(path, key);
      if (isIgnored(childPath, options)) continue;
      const hasExpected = Object.prototype.hasOwnProperty.call(expected, key);
      const hasActual = Object.prototype.hasOwnProperty.call(actual, key);
      if (!hasExpected) {
        differences.push({ path: pathToString(childPath), kind: "added", actual: actual[key] });
      } else if (!hasActual) {
        differences.push({ path: pathToString(childPath), kind: "removed", expected: expected[key] });
      } else {
        diffValues(expected[key], actual[key], childPath, options, differences);
      }
    }
    return;
  }

  differences.push({ path: pathToString(path), kind: "changed", expected, actual });
}

const DEFAULT_IGNORE_PATHS = [
  "id",
  "timestamp",
  "request.requestId",
  "response.durationMs"
] as const;

const DEFAULT_IGNORE_HEADER_NAMES = [
  "date",
  "age",
  "x-request-id",
  "x-correlation-id",
  "cf-ray"
] as const;

export function compareExchanges(
  expected: CapturedExchange,
  actual: CapturedExchange,
  options: CompareOptions = {}
): ComparisonResult {
  const resolved = {
    ignorePaths: options.ignorePaths ?? [...DEFAULT_IGNORE_PATHS],
    ignoreHeaderNames: (options.ignoreHeaderNames ?? [...DEFAULT_IGNORE_HEADER_NAMES]).map((v) => v.toLowerCase())
  };
  const differences: Difference[] = [];
  diffValues(expected, actual, "$", resolved, differences);
  return { same: differences.length === 0, differences };
}
