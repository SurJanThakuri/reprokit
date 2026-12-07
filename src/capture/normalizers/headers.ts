import type { HeaderValue, ExchangeHeaders } from "../../types/exchange.js";

/** RFC 9110 field-name token characters. */
export const HEADER_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

/**
 * Header values may contain visible characters, spaces, and horizontal tabs.
 * Control characters, especially CR/LF/NUL, are rejected so a captured fixture
 * cannot smuggle header-injection payloads into later replay tooling.
 */
const HEADER_VALUE_PATTERN = /^[^\u0000-\u0008\u000A-\u001F\u007F]*$/;

export function isHeaderName(value: string): boolean {
  return value.length > 0 && value.length <= 256 && HEADER_NAME_PATTERN.test(value);
}

export function isHeaderValue(value: string): boolean {
  return HEADER_VALUE_PATTERN.test(value);
}

/**
 * Canonicalize header names and merge casing variants without dropping values.
 * The input object is never mutated.
 */
export function normalizeHeaders(
  headers: Readonly<Record<string, HeaderValue>>
): ExchangeHeaders {
  const merged = new Map<string, string[]>();

  for (const [name, rawValue] of Object.entries(headers)) {
    const key = name.toLowerCase();
    const values = Array.isArray(rawValue) ? [...rawValue] : [rawValue];
    const existing = merged.get(key);
    if (existing === undefined) {
      merged.set(key, values);
    } else {
      existing.push(...values);
    }
  }

  const output: ExchangeHeaders = {};
  for (const [key, values] of merged) {
    // Define an own data property so special keys such as "__proto__" are
    // preserved instead of mutating the object prototype.
    Object.defineProperty(output, key, {
      value: values.length === 1 ? values[0]! : values,
      enumerable: true,
      configurable: true,
      writable: true
    });
  }
  return output;
}

/** Return all values for a case-insensitively named header. */
export function getHeaderValues(
  headers: ExchangeHeaders,
  name: string
): string[] {
  const value = headers[name.toLowerCase()];
  if (value === undefined) return [];
  return Array.isArray(value) ? [...value] : [value];
}

/** Return the first value for a case-insensitively named header. */
export function getHeader(
  headers: ExchangeHeaders,
  name: string
): string | undefined {
  return getHeaderValues(headers, name)[0];
}
