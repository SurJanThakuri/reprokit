# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project aims to
follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.1] - 2026-12-15

### Added

- Bounded proxy request streaming: oversized request bodies are forwarded in full but omitted from capture (size-limit marker + warning) instead of being rejected with 413.
- Proxy now rejects WebSocket upgrades with an explicit 501 (CONNECT also returns 501 on the server `connect` event).
- `compare` human output shows match mode, differing count, and a reorder tip when index matching finds differences; JSON output includes `match`.

### Fixed

- CONNECT requests were not rejected by the HTTP request handler path; the proxy now responds on Node's `connect` event.

### Tests

- Expanded HAR and proxy error-path coverage (invalid shapes/limits, missing content, malformed JSON bodies, binary bodies, upstream 502, header exclusion, CONNECT/WebSocket rejection).

## [0.1.0] - 2026-12-15

First public release.

### Added

- Normalized, strictly validated `CapturedExchange` model with a versioned JSON fixture envelope.
- JSON and HAR 1.2 import (HAR base64 decoding, body-size limits, path-aware malformed-entry reporting).
- Deterministic, fail-closed sanitization for JSON values and captured exchanges (headers, cookies, query params, bodies) with manual-review reporting.
- Review kinds `embedded-email`, `embedded-phone`, and `embedded-credential` for conservative detection of sensitive values inside free text.
- Local loopback forwarding proxy capture with explicit target, sensitive-header exclusion, and body-size limits.
- Fixture comparison with configurable volatile-field ignores and `--match index|id|request`.
- Playwright route and MSW handler code generators.
- CLI commands: `init`, `sanitize`, `import`, `fixtures`, `compare`.
- `yarn examples:build`, `yarn test:coverage`, and `yarn verify:package`.
- CI (Ubuntu/Windows, Node 22) covering typecheck, tests, coverage, audit, build, pack, and packed-artifact verification.
- Tag-driven release workflow that verifies the tag, builds the tarball, and drafts a GitHub release (publishing remains manual).

### Security

- Deterministic mode requires an explicit secret; no hardcoded fallback.
- Proxy bodies larger than `maxBodyBytes` are omitted from capture (size-limit marker) but are still forwarded in full. ReproKit never forwards a truncated body and does not buffer an oversized body for capture.
- Sanitization is heuristic and is not proof of anonymization; see `SECURITY.md`.
