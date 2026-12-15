# Architecture

## Design principles

1. Offline imports and live capture normalize into one validated exchange model.
2. Capture adapters do not implement sanitization.
3. Sanitization is a separately tested pipeline with deterministic identity mapping.
4. Framework integrations are generated/exported by adapters and stay optional.
5. No raw credentials or original-to-synthetic maps are written by default.
6. Files are validated and written atomically; unsupported formats fail explicitly.

## Implemented modules (Milestones 1–4)

```text
src/
  adapters/        Playwright/MSW code generators
  capture/
    har/           HAR 1.2 import/normalization
    json/          JSON fixture import/export
    proxy/         local forwarding proxy capture
    normalizers/   header canonicalization
    warnings.ts    value-free security warnings
  compare/         fixture/exchange comparison
  config/          validated configuration and file loading
  engine/          createReproKit public instance
  errors/          structured error classes
  fixtures/        FixtureCollection
  ids/             canonical JSON and stable fixture IDs
  sanitizer/       field, header, cookie, and query sanitization
  schema/          Zod schemas and validation helpers
  types/           public exchange, fixture, and sanitization types
  util/            atomic file writes
  cli.ts           init, import, fixtures, compare, sanitize commands
  index.ts         public exports
```

## Data flow

```text
JSON file ─┐
HAR file  ─┼─> normalizer ─> CapturedExchange[] ─> validate ─> FixtureCollection
proxy     ─┘                                           │
                                                       ├─> sanitize (opt-in)
                                                       └─> atomic JSON export
```

HAR and proxy capture normalize into the same schema. Source-specific fields must not leak into the canonical model.

Sanitization has two entry points: `sanitize()` for arbitrary JSON values and `sanitizeExchange()` / `sanitizeExchanges()` for validated exchanges. Each creates one HMAC-based token function per run, so related exchanges share pseudonyms without persisting a mapping.

## Layering

- `types/` contains no runtime dependencies.
- `schema/` owns validation and normalization of the common model.
- `capture/*` reads external formats and produces canonical exchanges.
- `fixtures/` owns duplicate-safe in-memory management.
- `sanitizer/` transforms JSON bodies, headers, cookies, and URL query parameters, and produces a path-aware report. Exchange-aware entry points re-validate their output.
- `engine/` composes modules into the public API. No method relies on `this`.
- `cli.ts` is a thin presentation layer over the engine and config modules.

## Error model

All expected failures extend `ReproKitError`. Validation failures additionally expose path-aware `ValidationError.issues`. Errors never require callers to parse prose, and user-facing messages avoid echoing captured payloads or secrets.

## Proxy safety requirements

The proxy uses an explicit upstream target and binds to loopback by default. It rejects non-loopback binds and targets with embedded credentials. Authorization/cookie/proxy-authorization and configured excluded headers are not persisted in captured exchanges. Oversized response bodies are omitted from capture but the response is still forwarded. Oversized request bodies are rejected with `413` and not forwarded (documented safety policy: avoids truncated forwarding and unbounded buffering). CONNECT tunneling is not supported. Streaming/WebSocket support is limited; unsupported cases should fail clearly rather than silently corrupt captures.

## Deterministic identifiers

Fixture IDs are content-addressed from request-defining data. Sanitization must preserve relationship consistency without changing IDs. Any future pseudonym mapping secret is caller-supplied and must never be persisted in fixtures.
