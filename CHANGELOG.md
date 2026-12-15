# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project aims to
follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
- Proxy request bodies above `maxBodyBytes` are rejected with `413` and are not forwarded. Oversized response bodies are omitted from capture but still forwarded.
- Sanitization is heuristic and is not proof of anonymization; see `SECURITY.md`.