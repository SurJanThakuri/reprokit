import type { CapturedExchange } from "../types/exchange.js";
import type { ImportWarning } from "../types/fixtures.js";

const SENSITIVE_HEADER_HINTS = [
  "authorization",
  "cookie",
  "credential",
  "token",
  "secret",
  "password",
  "api-key",
  "apikey",
  "session"
] as const;

const SENSITIVE_PARAMETER_PATTERN =
  /(token|secret|password|passwd|api[-_]?key|apikey|signature|credential|session|auth)/i;

function sensitiveHeaderNames(exchange: CapturedExchange): string[] {
  const names = new Set<string>();
  for (const headers of [exchange.request.headers, exchange.response.headers]) {
    for (const name of Object.keys(headers)) {
      const lower = name.toLowerCase();
      if (SENSITIVE_HEADER_HINTS.some((hint) => lower.includes(hint))) {
        names.add(lower);
      }
    }
  }
  return [...names].sort();
}

function sensitiveUrlParameters(exchange: CapturedExchange): string[] {
  let url: URL;
  try {
    url = new URL(exchange.request.url);
  } catch {
    return [];
  }

  const names = new Set<string>();
  for (const name of url.searchParams.keys()) {
    if (SENSITIVE_PARAMETER_PATTERN.test(name)) {
      names.add(name);
    }
  }
  return [...names].sort();
}

/**
 * Warn about credentials without ever including their values. Warnings are
 * deliberately conservative: a false positive is cheaper than leaking data.
 */
export function collectImportWarnings(
  exchange: CapturedExchange
): ImportWarning[] {
  const warnings: ImportWarning[] = [];

  const headers = sensitiveHeaderNames(exchange);
  if (headers.length > 0) {
    warnings.push({
      code: "SENSITIVE_HEADERS",
      message:
        `Exchange ${exchange.id} contains sensitive headers: ${headers.join(", ")}. ` +
        "Sanitize before sharing this fixture.",
      exchangeId: exchange.id
    });
  }

  const parameters = sensitiveUrlParameters(exchange);
  if (parameters.length > 0) {
    warnings.push({
      code: "SENSITIVE_URL_PARAMETERS",
      message:
        `Exchange ${exchange.id} contains sensitive query parameter names: ${parameters.join(", ")}. ` +
        "Their values were not included in this warning. Sanitize before sharing.",
      exchangeId: exchange.id
    });
  }

  return warnings;
}
