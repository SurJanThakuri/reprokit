import { z } from "zod";
import { ValidationError, type ValidationIssue } from "../errors/index.js";
import {
  isHeaderName,
  isHeaderValue,
  normalizeHeaders
} from "../capture/normalizers/headers.js";
import type {
  CapturedBody,
  CapturedExchange,
  CapturedRequest,
  CapturedResponse,
  ExchangeHeaders,
  HeaderValue,
  JsonValue
} from "../types/exchange.js";
import {
  summarizeIssues,
  zodIssuesToValidationIssues
} from "./format.js";
import { findJsonValueProblem } from "./json-value.js";

export const captureSourceSchema = z.enum(["json", "har", "proxy"]);

const HTTP_METHOD_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const FIXTURE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

export const jsonValueSchema = z
  .unknown()
  .superRefine((value, context) => {
    const problem = findJsonValueProblem(value);
    if (problem !== undefined) {
      context.addIssue({
        code: "custom",
        message: problem.message,
        path: problem.path
      });
    }
  })
  .transform((value) => value as JsonValue);

const headersSchema = z
  .unknown()
  .superRefine((value, context) => {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      context.addIssue({
        code: "custom",
        message: "Headers must be a plain object"
      });
      return;
    }

    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      context.addIssue({
        code: "custom",
        message: "Headers must be a plain object"
      });
      return;
    }

    if (Object.getOwnPropertySymbols(value).length > 0) {
      context.addIssue({
        code: "custom",
        message: "Header names must be strings"
      });
    }

    const seen = new Map<string, string>();
    for (const name of Object.keys(value as Record<string, unknown>)) {
      if (!isHeaderName(name)) {
        context.addIssue({
          code: "custom",
          message: "Invalid HTTP header name",
          path: [name]
        });
      }

      const descriptor = Object.getOwnPropertyDescriptor(value, name);
      const rawValue =
        descriptor !== undefined && "value" in descriptor
          ? (descriptor.value as unknown)
          : undefined;

      const validValue =
        typeof rawValue === "string" ||
        (Array.isArray(rawValue) &&
          rawValue.length > 0 &&
          rawValue.every((item) => typeof item === "string"));

      if (!validValue) {
        context.addIssue({
          code: "custom",
          message:
            "Header values must be strings or non-empty arrays of strings",
          path: [name]
        });
      } else {
        const values =
          typeof rawValue === "string" ? [rawValue] : (rawValue as string[]);
        if (!values.every((item) => isHeaderValue(item))) {
          context.addIssue({
            code: "custom",
            message:
              "Header values must not contain control characters such as CR, LF, or NUL",
            path: [name]
          });
        }
      }

      const lower = name.toLowerCase();
      const previous = seen.get(lower);
      if (previous !== undefined) {
        context.addIssue({
          code: "custom",
          message:
            `Header "${name}" collides with "${previous}" ignoring case. ` +
            "Use an array value to represent repeated headers.",
          path: [name]
        });
      } else {
        seen.set(lower, name);
      }
    }
  })
  .transform((headers): ExchangeHeaders =>
    normalizeHeaders(headers as Record<string, HeaderValue>)
  );

const bodyMetadataShape = {
  contentType: z.string().min(1).max(512).optional(),
  sizeBytes: z.number().int().nonnegative().optional(),
  truncated: z.boolean().optional()
};

const jsonBodySchema = z
  .object({
    ...bodyMetadataShape,
    kind: z.literal("json"),
    value: jsonValueSchema
  })
  .strict();

const textBodySchema = z
  .object({
    ...bodyMetadataShape,
    kind: z.literal("text"),
    text: z.string()
  })
  .strict();

const binaryBodySchema = z
  .object({
    ...bodyMetadataShape,
    kind: z.literal("binary"),
    base64: z
      .string()
      .refine(
        (value) =>
          value.length % 4 === 0 &&
          /^[A-Za-z0-9+/]*={0,2}$/.test(value),
        "Binary bodies must contain standard base64 data"
      )
  })
  .strict();

const omittedBodySchema = z
  .object({
    ...bodyMetadataShape,
    kind: z.literal("omitted"),
    reason: z.enum([
      "size-limit",
      "unsupported-content-type",
      "not-recorded"
    ])
  })
  .strict();

const sseEventSchema = z
  .object({
    id: z.string().optional(),
    event: z.string().optional(),
    data: z.string(),
    retry: z.number().int().nonnegative().optional()
  })
  .strict();

const sseBodySchema = z
  .object({
    ...bodyMetadataShape,
    kind: z.literal("sse"),
    events: z.array(sseEventSchema),
    truncated: z.boolean().optional()
  })
  .strict();

const webSocketFrameSchema = z
  .object({
    direction: z.enum(["client", "server"]),
    timestamp: z.string().datetime({ offset: true }),
    opcode: z.enum(["text", "binary", "ping", "pong", "close"]),
    data: z.string().optional(),
    base64: z.string().optional(),
    truncated: z.boolean().optional()
  })
  .strict();

const webSocketBodySchema = z
  .object({
    ...bodyMetadataShape,
    kind: z.literal("websocket"),
    url: z.string().min(1),
    protocol: z.string().optional(),
    frames: z.array(webSocketFrameSchema),
    truncated: z.boolean().optional(),
    closeCode: z.number().int().optional(),
    closeReason: z.string().optional()
  })
  .strict();

export const capturedBodySchema = z.discriminatedUnion("kind", [
  jsonBodySchema,
  textBodySchema,
  binaryBodySchema,
  omittedBodySchema,
  sseBodySchema,
  webSocketBodySchema
]);

const httpUrlSchema = z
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
        message: "URL must use the http or https protocol"
      });
    }

    if (url.username !== "" || url.password !== "") {
      context.addIssue({
        code: "custom",
        message:
          "URL must not contain embedded credentials. Remove them before importing."
      });
    }
  });

export const capturedRequestSchema = z
  .object({
    method: z
      .string()
      .min(1)
      .max(32)
      .regex(HTTP_METHOD_PATTERN, "Invalid HTTP method")
      .transform((method) => method.toUpperCase()),
    url: httpUrlSchema,
    headers: headersSchema,
    body: capturedBodySchema.optional(),
    requestId: z.string().min(1).max(256).optional()
  })
  .strict();

export const capturedResponseSchema = z
  .object({
    status: z.number().int().min(100).max(599),
    statusText: z.string().max(256).optional(),
    headers: headersSchema,
    body: capturedBodySchema.optional(),
    durationMs: z.number().finite().nonnegative().optional()
  })
  .strict();

export const capturedExchangeSchema = z
  .object({
    id: z.string().min(1).max(128).regex(
      FIXTURE_ID_PATTERN,
      "Fixture ids may contain only letters, numbers, underscores, and hyphens"
    ),
    timestamp: z.iso.datetime({ offset: true }),
    source: captureSourceSchema,
    request: capturedRequestSchema,
    response: capturedResponseSchema
  })
  .strict();

export interface ExchangeValidationSuccess {
  success: true;
  data: CapturedExchange;
}

export interface ExchangeValidationFailure {
  success: false;
  issues: ValidationIssue[];
}

export type ExchangeValidationResult =
  | ExchangeValidationSuccess
  | ExchangeValidationFailure;

function prefixIssues(
  issues: readonly ValidationIssue[],
  location: string
): ValidationIssue[] {
  return issues.map((issue) => ({
    ...issue,
    path: [location, ...issue.path]
  }));
}

export function validateExchange(input: unknown): ExchangeValidationResult {
  const result = capturedExchangeSchema.safeParse(input);
  if (result.success) {
    return { success: true, data: result.data };
  }

  return {
    success: false,
    issues: zodIssuesToValidationIssues(result.error)
  };
}

export function parseExchange(
  input: unknown,
  location = "exchange"
): CapturedExchange {
  const result = capturedExchangeSchema.safeParse(input);
  if (result.success) {
    return result.data;
  }

  const issues = prefixIssues(
    zodIssuesToValidationIssues(result.error),
    location
  );
  throw new ValidationError(
    `Invalid exchange at ${location}: ${summarizeIssues(issues)}`,
    issues
  );
}

/**
 * Validate an array of exchanges and report every invalid item, not only the
 * first one.
 */
export function parseExchanges(
  input: unknown,
  location = "exchanges"
): CapturedExchange[] {
  if (!Array.isArray(input)) {
    throw new ValidationError(`Invalid ${location}: expected an array`, [
      {
        path: [location],
        message: "Expected an array of exchanges",
        code: "invalid_type"
      }
    ]);
  }

  const exchanges: CapturedExchange[] = [];
  const issues: ValidationIssue[] = [];

  input.forEach((item, index) => {
    const result = capturedExchangeSchema.safeParse(item);
    if (result.success) {
      exchanges.push(result.data);
    } else {
      issues.push(
        ...prefixIssues(
          zodIssuesToValidationIssues(result.error),
          `${location}[${index}]`
        )
      );
    }
  });

  if (issues.length > 0) {
    throw new ValidationError(
      `Invalid exchanges at ${location}: ${summarizeIssues(issues)}`,
      issues
    );
  }

  return exchanges;
}

/**
 * Expose the canonical body type to callers that build fixtures
 * programmatically without duplicating schema inference.
 */
export type ParsedCapturedBody = CapturedBody;
export type ParsedCapturedRequest = CapturedRequest;
export type ParsedCapturedResponse = CapturedResponse;
