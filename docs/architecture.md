# Architecture

## Design principles

1. Offline imports and live capture normalize into one validated exchange model.
2. Capture adapters do not implement sanitization.
3. Sanitization is a separately tested pipeline with deterministic identity mapping.
4. Framework integrations are generated/exported by adapters and stay optional.
5. No raw credentials or original-to-synthetic maps are written by default.
6. Files are validated and written atomically; unsupported formats fail explicitly.

## Implemented modules (Milestone 1)

```text
src/
  capture/
    json/          JSON fixture import/export
    normalizers/   header canonicalization
    warnings.ts    value-free security warnings
  config/          validated configuration and file loading
  engine/          createReproKit public instance
  errors/          structured error classes
  fixtures/        FixtureCollection
  ids/             canonical JSON and stable fixture IDs
  sanitizer/       conservative field sanitization
  schema/          Zod schemas and validation helpers
  types/           public exchange, fixture, and sanitization types
  util/            atomic file writes
  cli.ts           init and sanitize commands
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

HAR and proxy normalizers are not implemented yet. Their output must satisfy the same schema; they must not introduce source-specific shapes.

## Layering

- `types/` contains no runtime dependencies.
- `schema/` owns validation and normalization of the common model.
- `capture/*` reads external formats and produces canonical exchanges.
- `fixtures/` owns duplicate-safe in-memory management.
- `sanitizer/` transforms arbitrary JSON and produces a report.
- `engine/` composes modules into the public API. No method relies on `this`.
- `cli.ts` is a thin presentation layer over the engine and config modules.

## Error model

All expected failures extend `ReproKitError`. Validation failures additionally expose path-aware `ValidationError.issues`. Errors never require callers to parse prose, and user-facing messages avoid echoing captured payloads or secrets.

## Proxy safety requirements (future milestone)

The proxy must use an explicit upstream target and bind to loopback by default. It must not expose an unauthenticated listener to a public interface. Authorization, cookie, and configured secret headers must be excluded from persisted captures. Capture failures must not modify upstream responses. Streaming, WebSocket, multipart, and unsupported binary payloads must be reported rather than silently truncated.

## Deterministic identifiers

Fixture IDs are content-addressed from request-defining data. Sanitization must preserve relationship consistency without changing IDs. Any future pseudonym mapping secret is caller-supplied and must never be persisted in fixtures.
