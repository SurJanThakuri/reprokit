/**
 * The normalized exchange model shared by every capture source.
 *
 * Header names are canonicalized to lowercase and repeated headers are
 * represented as arrays. Bodies are explicitly typed so binary payloads,
 * truncation, and intentionally omitted payloads are never ambiguous.
 */

export type CaptureSource = "json" | "har" | "proxy";

export type HeaderValue = string | string[];

/** Canonical headers: lowercase names, string values or arrays for repeats. */
export type ExchangeHeaders = Record<string, HeaderValue>;

export type JsonPrimitive = string | number | boolean | null;

export type JsonValue =
  | JsonPrimitive
  | JsonValue[]
  | { [key: string]: JsonValue };

export interface CapturedBodyMetadata {
  /** Media type associated with the body when known. */
  contentType?: string | undefined;
  /** Size of the body in bytes before any truncation. */
  sizeBytes?: number | undefined;
  /** True when the recorded body was truncated by a capture limit. */
  truncated?: boolean | undefined;
}

export interface JsonBody extends CapturedBodyMetadata {
  kind: "json";
  value: JsonValue;
}

export interface TextBody extends CapturedBodyMetadata {
  kind: "text";
  text: string;
}

export interface BinaryBody extends CapturedBodyMetadata {
  kind: "binary";
  /** Standard base64 encoded bytes. */
  base64: string;
}

export type OmittedBodyReason =
  | "size-limit"
  | "unsupported-content-type"
  | "not-recorded";

export interface OmittedBody extends CapturedBodyMetadata {
  kind: "omitted";
  reason: OmittedBodyReason;
}

export type CapturedBody = JsonBody | TextBody | BinaryBody | OmittedBody;

export interface CapturedRequest {
  /** Uppercase HTTP method. */
  method: string;
  url: string;
  headers: ExchangeHeaders;
  body?: CapturedBody | undefined;
  /** Upstream request identifier when one was observed. */
  requestId?: string | undefined;
}

export interface CapturedResponse {
  status: number;
  statusText?: string | undefined;
  headers: ExchangeHeaders;
  body?: CapturedBody | undefined;
  durationMs?: number | undefined;
}

export interface CapturedExchange {
  /**
   * Stable, path-safe fixture identifier. Generated identifiers use the
   * `rk_` prefix; imported identifiers are preserved when valid.
   */
  id: string;
  /** ISO 8601 timestamp with an explicit timezone. */
  timestamp: string;
  source: CaptureSource;
  request: CapturedRequest;
  response: CapturedResponse;
}

export interface FixtureIdentityInput {
  method: string;
  url: string;
  timestamp: string;
  requestBody?: unknown;
}
