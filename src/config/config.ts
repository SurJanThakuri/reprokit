import { z } from "zod";
import { ConfigurationError, type ValidationIssue } from "../errors/index.js";
import { summarizeIssues, zodIssuesToValidationIssues } from "../schema/format.js";
import type { CaptureSource } from "../types/exchange.js";
import type {
  CookieSanitizationAction,
  SanitizationAction
} from "../types/sanitization.js";

export const DEFAULT_PROXY_HOST = "127.0.0.1";
export const DEFAULT_PROXY_PORT = 8787;

export interface ReproKitLimits {
  /** Maximum JSON fixture file size accepted by an import. */
  maxImportBytes: number;
  /** Maximum number of exchanges accepted from one file. */
  maxExchangesPerImport: number;
  /** Maximum request or response body size retained by a capture. */
  maxBodyBytes: number;
}

export const DEFAULT_LIMITS: ReproKitLimits = {
  maxImportBytes: 25 * 1024 * 1024,
  maxExchangesPerImport: 10_000,
  maxBodyBytes: 10 * 1024 * 1024
};

export interface ProxyConfigInput {
  host?: string | undefined;
  port?: number | undefined;
  target: string;
  excludes?: string[] | undefined;
  /** URL patterns to allow. If set, only matching request URLs are proxied. */
  allow?: string[] | undefined;
  /** URL patterns to deny. Matching request URLs are rejected with 403. */
  deny?: string[] | undefined;
}

export interface CaptureConfigInput {
  sources?: CaptureSource[] | undefined;
  proxy?: ProxyConfigInput | undefined;
}

export interface SanitizationConfigInput {
  enabled?: boolean | undefined;
  deterministic?: boolean | undefined;
  /** Supply via a secret manager or environment variable; never commit it. */
  secret?: string | undefined;
  fields?: Record<string, SanitizationAction> | undefined;
  /** Header-name rules. Matching is case-insensitive. */
  headers?: Record<string, SanitizationAction> | undefined;
  /** Query-parameter rules. Matching is exact and case-sensitive. */
  query?: Record<string, SanitizationAction> | undefined;
  /** How all Cookie and Set-Cookie values are treated. */
  cookies?: CookieSanitizationAction | undefined;
}

export interface ReproKitConfig {
  output?: string | undefined;
  sanitization?: SanitizationConfigInput | undefined;
  capture?: CaptureConfigInput | undefined;
  limits?: Partial<ReproKitLimits> | undefined;
}

export interface ResolvedProxyConfig {
  host: string;
  port: number;
  target: string;
  excludes: string[];
  allow: string[];
  deny: string[];
}

export interface ResolvedCaptureConfig {
  sources: CaptureSource[];
  proxy?: ResolvedProxyConfig | undefined;
}

export interface ResolvedSanitizationConfig {
  enabled: boolean;
  deterministic: boolean;
  secret?: string | undefined;
  fields: Record<string, SanitizationAction>;
  headers: Record<string, SanitizationAction>;
  query: Record<string, SanitizationAction>;
  cookies: CookieSanitizationAction;
}

export interface ResolvedReproKitConfig {
  output: string;
  sanitization: ResolvedSanitizationConfig;
  capture: ResolvedCaptureConfig;
  limits: ReproKitLimits;
}

const sanitizationActionSchema = z.enum([
  "email",
  "phone",
  "remove",
  "redact",
  "token"
]);

const cookieSanitizationActionSchema = z.enum(["token", "redact", "remove"]);

const sanitizationFieldNameSchema = z
  .string()
  .min(1)
  .refine(
    (name) => name !== "__proto__",
    "\"__proto__\" is not a safe sanitization field name"
  );

const httpTargetSchema = z
  .string()
  .min(1)
  .max(8192)
  .superRefine((value, context) => {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      context.addIssue({ code: "custom", message: "Invalid URL" });
      return;
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      context.addIssue({
        code: "custom",
        message: "Proxy target must use the http or https protocol"
      });
    }
    if (url.username !== "" || url.password !== "") {
      context.addIssue({
        code: "custom",
        message: "Proxy target must not contain embedded credentials"
      });
    }
  });

const defaultSources: CaptureSource[] = ["json", "har", "proxy"];

const proxySchema = z
  .object({
    host: z.string().min(1).max(255).default(DEFAULT_PROXY_HOST),
    port: z.number().int().min(1).max(65535).default(DEFAULT_PROXY_PORT),
    target: httpTargetSchema,
    excludes: z.array(z.string().min(1)).default(() => []),
    allow: z.array(z.string().min(1)).default(() => []),
    deny: z.array(z.string().min(1)).default(() => [])
  })
  .strict();

const captureSchema = z
  .object({
    sources: z
      .array(z.enum(["json", "har", "proxy"]))
      .min(1)
      .default(() => [...defaultSources]),
    proxy: proxySchema.optional()
  })
  .strict();

const sanitizationSchema = z
  .object({
    enabled: z.boolean().default(true),
    deterministic: z.boolean().default(true),
    secret: z.string().min(1).optional(),
    fields: z
      .record(sanitizationFieldNameSchema, sanitizationActionSchema)
      .default(() => ({})),
    headers: z
      .record(sanitizationFieldNameSchema, sanitizationActionSchema)
      .default(() => ({})),
    query: z
      .record(sanitizationFieldNameSchema, sanitizationActionSchema)
      .default(() => ({})),
    cookies: cookieSanitizationActionSchema.default("token")
  })
  .strict();

const limitsSchema = z
  .object({
    maxImportBytes: z.number().int().positive().default(DEFAULT_LIMITS.maxImportBytes),
    maxExchangesPerImport: z
      .number()
      .int()
      .positive()
      .default(DEFAULT_LIMITS.maxExchangesPerImport),
    maxBodyBytes: z.number().int().positive().default(DEFAULT_LIMITS.maxBodyBytes)
  })
  .strict();

const configSchema = z
  .object({
    output: z.string().min(1).default("./fixtures"),
    sanitization: sanitizationSchema.default(() => ({
      enabled: true,
      deterministic: true,
      fields: {},
      headers: {},
      query: {},
      cookies: "token" as const
    })),
    capture: captureSchema.default(() => ({
      sources: [...defaultSources]
    })),
    limits: limitsSchema.default(() => ({ ...DEFAULT_LIMITS }))
  })
  .strict();

function findUnsafeConfigKey(root: unknown): string[] | undefined {
  const stack: Array<{ value: unknown; path: string[] }> = [
    { value: root, path: [] }
  ];
  const seen = new WeakSet<object>();

  while (stack.length > 0) {
    const { value, path } = stack.pop()!;
    if (typeof value !== "object" || value === null) continue;
    if (seen.has(value)) continue;
    seen.add(value);

    if (Array.isArray(value)) {
      value.forEach((item, index) => {
        stack.push({ value: item, path: [...path, String(index)] });
      });
      continue;
    }

    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (key === "__proto__") {
        return [...path, key];
      }
      stack.push({ value: record[key], path: [...path, key] });
    }
  }

  return undefined;
}

export function defineConfig<T extends ReproKitConfig>(config: T): T {
  return config;
}

/**
 * Validate and resolve configuration defaults. Unknown keys are rejected so a
 * misspelled security option cannot silently fall back to a permissive default.
 */
function assertPlainConfig(input: unknown): void {
  const isPlainObject =
    typeof input === "object" &&
    input !== null &&
    !Array.isArray(input) &&
    (Object.getPrototypeOf(input) === Object.prototype ||
      Object.getPrototypeOf(input) === null);

  if (!isPlainObject) {
    throw new ConfigurationError(
      "Invalid ReproKit configuration: expected a plain object"
    );
  }
}

export function parseConfig(input: unknown = {}): ResolvedReproKitConfig {
  assertPlainConfig(input);

  const unsafeKey = findUnsafeConfigKey(input);
  if (unsafeKey !== undefined) {
    const issues: ValidationIssue[] = [
      {
        path: unsafeKey,
        message: 'The "__proto__" key is not allowed in configuration',
        code: "custom"
      }
    ];
    throw new ConfigurationError(
      `Invalid ReproKit configuration: ${summarizeIssues(issues)}`,
      { details: { issues } }
    );
  }

  const result = configSchema.safeParse(input);
  if (result.success) {
    return result.data;
  }

  const issues: ValidationIssue[] = zodIssuesToValidationIssues(result.error);
  throw new ConfigurationError(
    `Invalid ReproKit configuration: ${summarizeIssues(issues)}`,
    { details: { issues } }
  );
}
