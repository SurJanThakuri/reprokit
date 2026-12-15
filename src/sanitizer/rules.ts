import type { SanitizationAction } from "../types/sanitization.js";

const FIELD_HINTS = [
  "token",
  "secret",
  "authorization",
  "cookie",
  "credential",
  "session",
  "api-key",
  "apikey"
] as const;

/**
 * Infer a transformation from an object key. This is intentionally
 * conservative: ambiguous keys fall through to manual review rather than
 * being silently rewritten.
 */
export function inferFieldAction(key: string): SanitizationAction | undefined {
  const lower = key.toLowerCase();

  if (lower.includes("email")) return "email";
  if (lower.includes("phone") || lower.includes("mobile")) return "phone";
  if (lower.includes("password")) return "remove";
  if (FIELD_HINTS.some((hint) => lower.includes(hint))) return "redact";

  return undefined;
}

/** Header names that should never be exported with their original values. */
export function inferHeaderAction(name: string): SanitizationAction | undefined {
  const lower = name.toLowerCase();

  if (lower === "cookie" || lower === "set-cookie") return "token";
  if (lower.includes("authorization")) return "redact";
  if (lower.includes("token")) return "redact";
  if (lower.includes("secret")) return "redact";
  if (lower.includes("password")) return "redact";
  if (lower.includes("credential")) return "redact";
  if (lower.includes("session")) return "redact";
  if (lower.includes("api-key") || lower.includes("apikey")) return "redact";

  return undefined;
}

const QUERY_SECRET_TERMS = [
  "token",
  "secret",
  "password",
  "passwd",
  "apikey",
  "api_key",
  "api-key",
  "signature",
  "credential",
  "authorization",
  "session"
] as const;

/**
 * Infer a transformation from a URL query parameter name. `auth` and `key`
 * are matched as whole segments so ordinary words such as "author" are not
 * needlessly rewritten.
 */
export function inferQueryAction(name: string): SanitizationAction | undefined {
  const lower = name.toLowerCase();
  const segments = lower.split(/[^a-z0-9]+/).filter((segment) => segment.length > 0);

  if (QUERY_SECRET_TERMS.some((term) => lower.includes(term))) return "redact";
  if (segments.includes("auth") || segments.includes("key")) return "redact";

  if (lower.includes("email") || segments.includes("mail")) return "email";
  if (
    lower.includes("phone") ||
    segments.includes("mobile") ||
    segments.includes("tel")
  ) {
    return "phone";
  }

  return undefined;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EMAIL_IN_TEXT_PATTERN = /[^\s@]+@[^\s@]+\.[^\s@]+/;
// Conservative phone match: optional +, separators, at least 10 digits total.
const PHONE_PATTERN = /(?<!\w)(?:\+?\d[\d\s().-]{8,}\d)(?!\w)/;
const BEARER_PATTERN = /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/i;
// Common API key/token prefixes; keep specific to avoid normal words.
const API_KEY_PATTERN =
  /\b(?:sk_(?:live|test)_[A-Za-z0-9]{8,}|pk_(?:live|test)_[A-Za-z0-9]{8,}|gh[pousr]_[A-Za-z0-9]{8,}|AIza[0-9A-Za-z\-_]{8,}|xox[baprs]-[A-Za-z0-9-]{8,}|AKIA[0-9A-Z]{12,})\b/;

/** Detect a whole-string email value for manual-review reporting. */
export function looksLikeEmail(value: string): boolean {
  return EMAIL_PATTERN.test(value.trim());
}

/** Detect an email-like value embedded in free text. */
export function containsEmail(value: string): boolean {
  return EMAIL_IN_TEXT_PATTERN.test(value);
}

export function containsPhone(value: string): boolean {
  const match = PHONE_PATTERN.exec(value);
  if (!match) return false;
  const digits = match[0].replace(/\D/g, "");
  return digits.length >= 10 && digits.length <= 15;
}

export function containsCredential(value: string): boolean {
  return BEARER_PATTERN.test(value) || API_KEY_PATTERN.test(value);
}
