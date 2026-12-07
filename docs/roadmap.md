# Roadmap

## 0.1 — Core (Milestone 1 complete)

- [x] Normalized capture model with explicit body encodings.
- [x] Strict validation schemas and structured validation errors.
- [x] Stable, content-addressed fixture identifiers.
- [x] JSON fixture import/export with versioned envelope, limits, duplicate checks, and atomic writes.
- [x] Duplicate-safe fixture collection and filtering.
- [x] Validated configuration loading.
- [x] Conservative sanitizer foundation; deterministic mode requires an explicit secret.
- [x] Import security warnings that never include sensitive values.
- [ ] Full CLI command set (`import`, `fixtures`, `compare`) — Milestone 6.

## 0.2 — Sanitization (Milestone 2 complete)

- [x] Field and pattern detection with manual-review reporting.
- [x] Header, cookie, and URL query sanitization.
- [x] Deterministic mapping shared across related fixtures.
- [x] User-defined transformations.
- [x] Expanded security tests and documentation.

## 0.3 — Capture (Milestone 3 complete)

- [x] HAR 1.2 importer with base64 and malformed-entry reporting.
- [x] Local forwarding proxy with explicit target, loopback default, exclusions, and body limits.
- [x] Cross-platform integration tests against a mock upstream.

## 0.4 — Reproduction (Milestone 4 complete)

- [x] Fixture comparison with configurable volatile fields.
- [x] Playwright and MSW generators.
- [x] CI examples.

## Later

- OpenAPI-derived fixtures.
- More adapters.
- Database export formats.
