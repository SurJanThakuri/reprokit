import { createHmac, randomBytes } from "node:crypto";
import { ConfigurationError, ValidationError } from "../errors/index.js";
import { parseExchange } from "../schema/exchange.js";
import { formatIssuePath } from "../schema/format.js";
import { findJsonValueProblem } from "../schema/json-value.js";
import type {
  CapturedBody,
  CapturedExchange,
  ExchangeHeaders,
  JsonValue
} from "../types/exchange.js";
import type {
  CookieSanitizationAction,
  SanitizationAction,
  SanitizationReport,
  SanitizationResult
} from "../types/sanitization.js";
import {
  containsCredential,
  containsEmail,
  containsPhone,
  inferFieldAction,
  inferHeaderAction,
  inferQueryAction,
  looksLikeEmail
} from "./rules.js";

export interface SanitizeOptions {
  fields?: Record<string, SanitizationAction>;
  /** Required when deterministic replacements are enabled. */
  secret?: string;
  deterministic?: boolean;
}

/**
 * Exchange-aware options. Header rules are matched case-insensitively because
 * HTTP header names are case-insensitive; query rules are matched exactly.
 */
export interface SanitizeExchangeOptions extends SanitizeOptions {
  headers?: Record<string, SanitizationAction>;
  query?: Record<string, SanitizationAction>;
  cookies?: CookieSanitizationAction;
}

interface SanitizerContext {
  fields: Readonly<Record<string, SanitizationAction>>;
  headers: Readonly<Record<string, SanitizationAction>>;
  query: Readonly<Record<string, SanitizationAction>>;
  cookies: CookieSanitizationAction;
  makeToken: (value: string) => string;
  report: SanitizationReport;
}

const COOKIE_PAIR_PATTERN = /^(\s*[^=;\s]+\s*=\s*)([\s\S]*)$/;

const SET_COOKIE_ATTRIBUTES = new Set([
  "path",
  "domain",
  "expires",
  "max-age",
  "samesite",
  "secure",
  "httponly",
  "priority",
  "partitioned"
]);

function stableToken(value: string, secret: string): string {
  return createHmac("sha256", secret).update(value).digest("hex").slice(0, 12);
}

function randomToken(): string {
  return randomBytes(12).toString("hex");
}

function replacement(
  value: unknown,
  action: SanitizationAction,
  token: string
): unknown {
  switch (action) {
    case "email":
      return `user-${token.slice(0, 8)}@example.test`;
    case "phone":
      return `202555${token.slice(0, 4).replace(/[a-f]/g, "0")}`;
    case "token":
      return `tok_${token.slice(0, 12)}`;
    case "remove":
      return undefined;
    case "redact":
      return "[REDACTED]";
  }
}

function ownRule(
  rules: Readonly<Record<string, SanitizationAction>>,
  name: string
): SanitizationAction | undefined {
  return Object.hasOwn(rules, name) ? rules[name] : undefined;
}

function setOwn<T extends object>(target: T, key: string, value: unknown): void {
  // Use an own data property so keys such as "__proto__" cannot alter the
  // output prototype or be silently dropped.
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    configurable: true,
    writable: true
  });
}

function fieldPath(base: string, key: string): string {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key)
    ? `${base}.${key}`
    : `${base}[${JSON.stringify(key)}]`;
}

function indexPath(base: string, index: number): string {
  return `${base}[${index}]`;
}

function addUnclassifiedKey(ctx: SanitizerContext, key: string): void {
  if (!ctx.report.unclassifiedKeys.includes(key)) {
    ctx.report.unclassifiedKeys.push(key);
  }
}

function addReview(
  ctx: SanitizerContext,
  path: string,
  kind: SanitizationReport["reviewItems"][number]["kind"],
  message: string
): void {
  const exists = ctx.report.reviewItems.some(
    (item) => item.path === path && item.kind === kind
  );
  if (!exists) {
    ctx.report.reviewItems.push({ path, kind, message });
  }
}

function reviewStringValue(
  value: string,
  path: string,
  ctx: SanitizerContext
): void {
  if (containsEmail(value)) {
    addReview(
      ctx,
      path,
      "unclassified-email",
      `Value at ${path} contains an email-like value but has no rule. Review it manually.`
    );
  }
  if (containsPhone(value)) {
    addReview(
      ctx,
      path,
      "embedded-phone",
      `Value at ${path} contains a phone-like value but has no rule. Review it manually.`
    );
  }
  if (containsCredential(value)) {
    addReview(
      ctx,
      path,
      "embedded-credential",
      `Value at ${path} contains a credential/token-like value but has no rule. Review it manually.`
    );
  }
}

function createContext(options: SanitizeOptions): SanitizerContext {
  const deterministic = options.deterministic ?? true;

  let makeToken: (value: string) => string;
  if (deterministic) {
    const secret = options.secret;
    if (secret === undefined || secret === "") {
      throw new ConfigurationError(
        "Deterministic sanitization requires an explicit secret. " +
          "Set sanitization.secret, pass options.secret, or use REPROKIT_SANITIZATION_SECRET. " +
          "If reproducibility is not needed, explicitly disable deterministic mode.",
        {
          details: {
            setting: "sanitization.secret",
            environmentVariable: "REPROKIT_SANITIZATION_SECRET"
          }
        }
      );
    }
    makeToken = (value) => stableToken(value, secret);
  } else {
    makeToken = () => randomToken();
  }

  const tokenCache = new Map<string, string>();
  const cachedToken = (value: string): string => {
    const cached = tokenCache.get(value);
    if (cached !== undefined) return cached;
    const token = makeToken(value);
    tokenCache.set(value, token);
    return token;
  };

  const exchangeOptions = options as SanitizeExchangeOptions;
  const report: SanitizationReport = {
    scannedValues: 0,
    transformedValues: 0,
    unclassifiedKeys: [],
    reviewItems: [],
    warnings: [
      "Field-name detection is heuristic. Review all exported fixtures; this is not a guarantee of anonymization."
    ]
  };

  if (!deterministic) {
    report.warnings.push(
      "Deterministic replacement is disabled. Synthetic values will differ between runs and cannot be correlated across fixtures."
    );
  }

  return {
    fields: options.fields ?? {},
    headers: exchangeOptions.headers ?? {},
    query: exchangeOptions.query ?? {},
    cookies: exchangeOptions.cookies ?? "token",
    makeToken: cachedToken,
    report
  };
}

function finishReport(ctx: SanitizerContext): SanitizationReport {
  if (ctx.report.reviewItems.length > 0) {
    ctx.report.warnings.push(
      `${ctx.report.reviewItems.length} value(s) need manual review. Review report.reviewItems before sharing.`
    );
  }
  return ctx.report;
}

function assertJsonValue(input: unknown): void {
  const problem = findJsonValueProblem(input);
  if (problem === undefined) return;

  const issuePath = problem.path.map((segment) => String(segment));
  throw new ValidationError(
    `Invalid sanitization input at ${formatIssuePath(issuePath)}: ${problem.message}`,
    [
      {
        path: issuePath,
        message: problem.message,
        code: "custom"
      }
    ]
  );
}

function walkValue(
  value: unknown,
  ctx: SanitizerContext,
  path: string
): unknown {
  if (Array.isArray(value)) {
    return value.map((item, index) => walkValue(item, ctx, indexPath(path, index)));
  }

  if (value === null || typeof value !== "object") return value;

  const output: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    ctx.report.scannedValues += 1;
    const childPath = fieldPath(path, key);
    const explicit = ownRule(ctx.fields, key);
    const action = explicit ?? inferFieldAction(key);

    if (action === undefined && child !== null && typeof child === "object") {
      setOwn(output, key, walkValue(child, ctx, childPath));
      continue;
    }

    if (action === undefined) {
      if (typeof child === "string") {
        if (looksLikeEmail(child)) {
          addUnclassifiedKey(ctx, key);
          addReview(
            ctx,
            childPath,
            "unclassified-email",
            `Value at ${childPath} looks like an email address but has no field rule. Review it manually.`
          );
        } else if (containsEmail(child)) {
          addUnclassifiedKey(ctx, key);
          addReview(
            ctx,
            childPath,
            "embedded-email",
            `Value at ${childPath} contains an email-like value but has no field rule. Review it manually.`
          );
        }

        if (containsPhone(child)) {
          addReview(
            ctx,
            childPath,
            "embedded-phone",
            `Value at ${childPath} contains a phone-like value but has no field rule. Review it manually.`
          );
        }

        if (containsCredential(child)) {
          addReview(
            ctx,
            childPath,
            "embedded-credential",
            `Value at ${childPath} contains a credential/token-like value but has no field rule. Review it manually.`
          );
        }
      }
      setOwn(output, key, child);
      continue;
    }

    ctx.report.transformedValues += 1;
    const transformed = replacement(
      child,
      action,
      ctx.makeToken(String(child))
    );
    if (transformed !== undefined) {
      setOwn(output, key, transformed);
    }
  }
  return output;
}

function applyAction(
  value: string,
  action: SanitizationAction,
  ctx: SanitizerContext
): string | undefined {
  const transformed = replacement(value, action, ctx.makeToken(value));
  return transformed === undefined ? undefined : String(transformed);
}

function sanitizeCookiePair(
  part: string,
  action: SanitizationAction,
  ctx: SanitizerContext,
  path: string
): { value: string; changed: boolean } {
  const match = COOKIE_PAIR_PATTERN.exec(part);
  if (match === null) {
    addReview(
      ctx,
      path,
      "cookie",
      `A cookie segment at ${path} could not be parsed and was redacted.`
    );
    return { value: "[REDACTED]", changed: true };
  }

  const prefix = match[1] ?? "";
  const rawValue = match[2] ?? "";
  if (rawValue.trim() === "") return { value: part, changed: false };

  const leading = /^\s*/.exec(rawValue)?.[0] ?? "";
  const trailing = /\s*$/.exec(rawValue)?.[0] ?? "";
  const core = rawValue.trim();
  const quoted = core.length >= 2 && core.startsWith('"') && core.endsWith('"');
  const inner = quoted ? core.slice(1, -1) : core;
  if (inner === "") return { value: part, changed: false };

  const next = applyAction(inner, action, ctx);
  if (next === undefined) {
    return { value: "[REDACTED]", changed: true };
  }

  const replaced = quoted ? `"${next}"` : next;
  return {
    value: `${prefix}${leading}${replaced}${trailing}`,
    changed: replaced !== core
  };
}

function sanitizeCookieHeader(
  value: string,
  action: SanitizationAction,
  ctx: SanitizerContext,
  path: string
): { value: string; changed: boolean } {
  if (action === "redact") {
    return { value: "[REDACTED]", changed: value !== "[REDACTED]" };
  }

  let changed = false;
  const pairs = value.split(";").map((part) => {
    const result = sanitizeCookiePair(part, action, ctx, path);
    if (result.changed) changed = true;
    return result.value;
  });

  return { value: pairs.join("; "), changed };
}

function sanitizeSetCookie(
  value: string,
  action: SanitizationAction,
  ctx: SanitizerContext,
  path: string
): { value: string; changed: boolean } {
  if (action === "redact") {
    return { value: "[REDACTED]", changed: value !== "[REDACTED]" };
  }

  const parts = value.split(";");
  const first = parts[0] ?? "";
  const firstResult = sanitizeCookiePair(first, action, ctx, path);
  let changed = firstResult.changed;

  const attributes = parts.slice(1).map((part) => {
    const trimmed = part.trim();
    if (trimmed === "") return part;

    const equals = trimmed.indexOf("=");
    const name = (equals === -1 ? trimmed : trimmed.slice(0, equals))
      .trim()
      .toLowerCase();

    if (equals === -1 || SET_COOKIE_ATTRIBUTES.has(name)) {
      return part;
    }

    // An unknown name=value segment may be a malformed second cookie. Treat
    // its value as sensitive rather than preserving it as an attribute.
    const result = sanitizeCookiePair(part, action, ctx, path);
    if (result.changed) changed = true;
    return result.value;
  });

  return { value: [firstResult.value, ...attributes].join(";"), changed };
}

function resolveHeaderAction(
  name: string,
  ctx: SanitizerContext
): SanitizationAction | undefined {
  const lower = name.toLowerCase();
  const direct = ownRule(ctx.headers, name) ?? ownRule(ctx.headers, lower);
  if (direct !== undefined) return direct;

  // Header rules are case-insensitive even when a caller supplies mixed-case
  // keys programmatically.
  for (const [key, action] of Object.entries(ctx.headers)) {
    if (key.toLowerCase() === lower) return action;
  }

  if (lower === "cookie" || lower === "set-cookie") return ctx.cookies;
  return inferHeaderAction(lower);
}

function sanitizeHeaders(
  headers: ExchangeHeaders,
  ctx: SanitizerContext,
  path: string
): ExchangeHeaders {
  const output: ExchangeHeaders = {};

  for (const [name, raw] of Object.entries(headers)) {
    const values = Array.isArray(raw) ? raw : [raw];
    const action = resolveHeaderAction(name, ctx);
    const headerPath = fieldPath(path, name);

    if (action === undefined) {
      for (const value of values) {
        ctx.report.scannedValues += 1;
        reviewStringValue(value, headerPath, ctx);
      }
      setOwn(output, name, raw);
      continue;
    }

    if (action === "remove") {
      ctx.report.scannedValues += values.length;
      ctx.report.transformedValues += values.length;
      continue;
    }

    const lower = name.toLowerCase();
    let transformed = 0;
    const nextValues = values.map((value) => {
      ctx.report.scannedValues += 1;

      if (lower === "cookie") {
        const result = sanitizeCookieHeader(value, action, ctx, headerPath);
        if (result.changed) transformed += 1;
        return result.value;
      }

      if (lower === "set-cookie") {
        const result = sanitizeSetCookie(value, action, ctx, headerPath);
        if (result.changed) transformed += 1;
        return result.value;
      }

      const next = applyAction(value, action, ctx);
      if (next === undefined) {
        transformed += 1;
        return "[REDACTED]";
      }
      if (next !== value) transformed += 1;
      return next;
    });

    ctx.report.transformedValues += transformed;
    setOwn(output, name, Array.isArray(raw) ? nextValues : nextValues[0]!);
  }

  return output;
}

function resolveQueryAction(
  name: string,
  ctx: SanitizerContext
): SanitizationAction | undefined {
  const explicit = ownRule(ctx.query, name);
  if (explicit !== undefined) return explicit;
  return inferQueryAction(name);
}

function sanitizeUrl(
  urlString: string,
  ctx: SanitizerContext,
  path: string
): string {
  let url: URL;
  try {
    url = new URL(urlString);
  } catch {
    addReview(
      ctx,
      path,
      "sensitive-query-parameter",
      `The URL at ${path} could not be parsed; its query parameters were left unchanged.`
    );
    return urlString;
  }

  const entries = [...url.searchParams.entries()];
  if (entries.length === 0) return urlString;

  const params = new URLSearchParams();
  let changed = false;

  for (const [name, value] of entries) {
    ctx.report.scannedValues += 1;
    const action = resolveQueryAction(name, ctx);

    if (action === undefined) {
      if (looksLikeEmail(value)) {
        addReview(
          ctx,
          `${path}?${name}`,
          "unclassified-email",
          `Query parameter "${name}" looks like it contains an email address but has no rule. Review it manually.`
        );
      }
      params.append(name, value);
      continue;
    }

    // Do not invent a value for an intentionally empty parameter.
    if (value === "") {
      params.append(name, value);
      continue;
    }

    const next = applyAction(value, action, ctx);
    if (next === undefined) {
      changed = true;
      ctx.report.transformedValues += 1;
      continue;
    }

    if (next !== value) {
      changed = true;
      ctx.report.transformedValues += 1;
    }
    params.append(name, next);
  }

  if (!changed) return urlString;

  url.search = params.toString();
  return url.toString();
}

function sanitizeBody(
  body: CapturedBody,
  ctx: SanitizerContext,
  path: string
): CapturedBody {
  switch (body.kind) {
    case "json":
      return {
        ...body,
        value: walkValue(body.value, ctx, `${path}.value`) as JsonValue
      };
    case "text":
      if (containsEmail(body.text)) {
        addReview(
          ctx,
          `${path}.text`,
          "unclassified-email",
          `The text body at ${path} contains an email-like value that was not rewritten. Review it manually.`
        );
      }
      if (containsPhone(body.text)) {
        addReview(
          ctx,
          `${path}.text`,
          "embedded-phone",
          `The text body at ${path} contains a phone-like value that was not rewritten. Review it manually.`
        );
      }
      if (containsCredential(body.text)) {
        addReview(
          ctx,
          `${path}.text`,
          "embedded-credential",
          `The text body at ${path} contains a credential/token-like value that was not rewritten. Review it manually.`
        );
      }
      return body;
    case "sse": {
      let changed = false;
      const events = body.events.map((event, index) => {
        const dataPath = `${path}.events[${index}].data`;
        const trimmed = event.data.trimStart();
        if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
          try {
            const parsed = JSON.parse(event.data) as unknown;
            const sanitized = walkValue(parsed as JsonValue, ctx, `${dataPath}`) as JsonValue;
            const next = JSON.stringify(sanitized);
            if (next !== event.data) {
              changed = true;
              return { ...event, data: next };
            }
            return event;
          } catch {
            // fall through to text checks
          }
        }
        if (containsEmail(event.data) || containsPhone(event.data) || containsCredential(event.data)) {
          reviewStringValue(event.data, dataPath, ctx);
        }
        return event;
      });
      return changed ? { ...body, events } : body;
    }
    case "websocket": {
      let changed = false;
      const frames = body.frames.map((frame, index) => {
        if (frame.data === undefined) return frame;
        const framePath = `${path}.frames[${index}].data`;
        const trimmed = frame.data.trimStart();
        if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
          try {
            const parsed = JSON.parse(frame.data) as unknown;
            const sanitized = walkValue(parsed as JsonValue, ctx, framePath) as JsonValue;
            const next = JSON.stringify(sanitized);
            if (next !== frame.data) {
              changed = true;
              return { ...frame, data: next };
            }
            return frame;
          } catch {
            // fall through
          }
        }
        if (containsEmail(frame.data) || containsPhone(frame.data) || containsCredential(frame.data)) {
          reviewStringValue(frame.data, framePath, ctx);
        }
        return frame;
      });
      return changed ? { ...body, frames } : body;
    }
    case "binary":
    case "omitted":
      return body;
  }
}

function sanitizeExchangeWithContext(
  exchange: CapturedExchange,
  ctx: SanitizerContext
): CapturedExchange {
  const requestBody =
    exchange.request.body === undefined
      ? undefined
      : sanitizeBody(exchange.request.body, ctx, "request.body");
  const responseBody =
    exchange.response.body === undefined
      ? undefined
      : sanitizeBody(exchange.response.body, ctx, "response.body");

  return {
    id: exchange.id,
    timestamp: exchange.timestamp,
    source: exchange.source,
    request: {
      method: exchange.request.method,
      url: sanitizeUrl(exchange.request.url, ctx, "request.url"),
      headers: sanitizeHeaders(exchange.request.headers, ctx, "request.headers"),
      ...(requestBody === undefined ? {} : { body: requestBody }),
      ...(exchange.request.requestId === undefined
        ? {}
        : { requestId: exchange.request.requestId })
    },
    response: {
      status: exchange.response.status,
      headers: sanitizeHeaders(
        exchange.response.headers,
        ctx,
        "response.headers"
      ),
      ...(exchange.response.statusText === undefined
        ? {}
        : { statusText: exchange.response.statusText }),
      ...(responseBody === undefined ? {} : { body: responseBody }),
      ...(exchange.response.durationMs === undefined
        ? {}
        : { durationMs: exchange.response.durationMs })
    }
  };
}

/**
 * Recursively transform an arbitrary JSON value according to field rules and
 * conservative key heuristics. The input object is not mutated.
 *
 * Detection is heuristic and must not be treated as proof of anonymization.
 */
export function sanitize<T>(
  input: T,
  options: SanitizeOptions = {}
): SanitizationResult<T> {
  const ctx = createContext(options);
  assertJsonValue(input);

  return {
    data: walkValue(input, ctx, "$") as T,
    report: finishReport(ctx)
  };
}

/**
 * Sanitize one validated exchange, including sensitive headers, cookies, and
 * URL query parameters. The result is validated again before it is returned.
 */
export function sanitizeExchange(
  exchange: CapturedExchange,
  options: SanitizeExchangeOptions = {}
): SanitizationResult<CapturedExchange> {
  const parsed = parseExchange(exchange);
  const ctx = createContext(options);
  const data = parseExchange(sanitizeExchangeWithContext(parsed, ctx));

  return { data, report: finishReport(ctx) };
}

/**
 * Sanitize related exchanges with one shared deterministic mapping. Repeated
 * values in different exchanges receive the same synthetic replacement.
 */
export function sanitizeExchanges(
  exchanges: readonly CapturedExchange[],
  options: SanitizeExchangeOptions = {}
): SanitizationResult<CapturedExchange[]> {
  const ctx = createContext(options);
  const data = exchanges.map((exchange, index) => {
    const location = `exchanges[${index}]`;
    const parsed = parseExchange(exchange, location);
    return parseExchange(
      sanitizeExchangeWithContext(parsed, ctx),
      location
    );
  });

  return { data, report: finishReport(ctx) };
}
