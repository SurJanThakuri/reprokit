# Normalized data model

Every capture source normalizes into `CapturedExchange`. The model is strict: unknown fields are rejected so a typo or unsupported feature cannot silently change fixture meaning.

## Exchange

```ts
interface CapturedExchange {
  id: string;                 // path-safe, stable fixture identifier
  timestamp: string;          // ISO 8601 with explicit timezone
  source: "json" | "har" | "proxy";
  request: CapturedRequest;
  response: CapturedResponse;
}
```

### Request

```ts
interface CapturedRequest {
  method: string;             // normalized to uppercase
  url: string;                // http(s), no embedded credentials
  headers: ExchangeHeaders;
  body?: CapturedBody;
  requestId?: string;         // upstream trace/request ID when observed
}
```

### Response

```ts
interface CapturedResponse {
  status: number;             // 100–599
  statusText?: string;
  headers: ExchangeHeaders;
  body?: CapturedBody;
  durationMs?: number;
}
```

## Headers

Header names are canonicalized to lowercase. A repeated header is represented as an array:

```json
{
  "content-type": "application/json",
  "set-cookie": ["a=1; Path=/", "b=2; Path=/"]
}
```

Two object keys that differ only by case are rejected rather than merged implicitly, because that is usually a malformed capture. Use an array for legitimate repeats. Header values containing control characters (including CR, LF, and NUL) are rejected to prevent header injection in downstream replay tooling. Helpers:

- `getHeader(headers, "set-cookie")` returns the first value.
- `getHeaderValues(headers, "set-cookie")` returns all values.
- `normalizeHeaders(headers)` canonicalizes a header map.

Cookies remain in the `cookie` and `set-cookie` headers. There is no lossy separate cookie representation.

## Bodies

Bodies are explicit tagged unions. `body` being absent means no body was recorded; it is different from an intentionally omitted body.

```ts
type CapturedBody =
  | { kind: "json"; value: JsonValue; contentType?; sizeBytes?; truncated? }
  | { kind: "text"; text: string; contentType?; sizeBytes?; truncated? }
  | { kind: "binary"; base64: string; contentType?; sizeBytes?; truncated? }
  | {
      kind: "omitted";
      reason: "size-limit" | "unsupported-content-type" | "not-recorded";
      contentType?;
      sizeBytes?;
      truncated?;
    };
```

- JSON bodies must be real JSON values: no `undefined`, functions, `bigint`, `Date`, symbol keys, non-finite numbers, or cycles.
- Binary bytes use standard base64.
- `sizeBytes` describes the original body size when known.
- `truncated` records that a capture limit changed the body.
- `omitted` makes deliberate non-capture visible and reportable.

JSON validation is iterative with a nesting limit (100 levels) and a node limit, so deeply nested untrusted input returns a validation error instead of overflowing the stack.

## Stable IDs

`createFixtureId()` hashes:

- normalized method,
- exact URL,
- timestamp,
- JSON request body (with sorted object keys).

The result is `rk_` followed by 24 hex characters (96 bits of a SHA-256 digest). Source, response content, response headers, and timing deliberately do not affect the ID: re-importing the same request occurrence does not churn identifiers, while a different request body or URL does. `stableStringify()` and `computeFixtureFingerprint()` are exported for advanced use.

IDs are restricted to letters, numbers, underscores, and hyphens so they remain safe as filenames and path segments.

## Fixture envelope

```json
{
  "format": "reprokit.fixtures",
  "version": 1,
  "metadata": { "generator": "optional", "exportedAt": "optional" },
  "exchanges": []
}
```

The `metadata` field is optional. Exports omit `exportedAt` unless the caller supplies it, keeping repeated exports reproducible. Imports accept the envelope, a bare exchange array, or one exchange. Duplicate IDs in one import or export set are rejected explicitly.

## Limits and safety

- `limits.maxImportBytes` is checked before reading a fixture file.
- `limits.maxExchangesPerImport` is checked before schema validation work.
- `limits.maxBodyBytes` is reserved for HAR and proxy capture.
- Fixture writes go to a temporary file in the destination directory and are renamed into place.
- Import warnings identify sensitive header names and query parameter names but never include their values.
- Exchange-aware sanitization preserves IDs, header names, cookie names, `Set-Cookie` attributes, query parameter order, and repeated parameters while replacing sensitive values.
- Sanitization re-validates every rewritten exchange, so malformed output cannot pass export validation.
