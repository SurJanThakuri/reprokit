# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project aims to
follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- `reprokit fixtures` filtering by method, URL, status, and source.
- `compare --match index|id|request` so reordered recordings can be paired
  before comparison.
- Review kinds `embedded-email`, `embedded-phone`, and `embedded-credential`
  for conservative detection of sensitive values inside free text.
- `yarn examples:build` plus a regression test that keeps the committed
  sanitized example reproducible.
- `yarn verify:package` to install the packed tarball and exercise its CLI and
  library entry points.
- `yarn test:coverage` with the v8 coverage provider.
- Release checklist in `docs/release.md`.

### Changed

- `sanitize` now routes HAR input through the HAR importer and the
  exchange-aware pipeline, exporting a validated fixture envelope. Malformed
  HAR fails with a non-zero exit instead of falling back to generic JSON
  sanitization.
- `.json` and `.har` inputs now produce `*.sanitized.json` output names.
- Dev toolchain: vitest 4, tsup 9 (esbuild 0.28), refreshed node-gyp/tar
  resolution. `engines.node` is now `>=22.18.0`.

### Fixed

- `compare` ignored only dotted header paths, so `ignoreHeaderNames` (and the
  defaults `x-request-id`, `x-correlation-id`, `cf-ray`) never matched
  hyphenated header names.
- Oversized proxy requests no longer emit an unhandled upstream rejection when
  rejected with `413`.
- Roadmap docs contained encoding artifacts.

### Security

- Proxy request bodies above `maxBodyBytes` are rejected with `413` and are not
  forwarded, avoiding truncated forwarding and unbounded buffering. Oversized
  response bodies are omitted from capture but still forwarded.
- Sanitization remains heuristic and is not proof of anonymization; see
  `SECURITY.md`.

## [0.1.0] - unreleased

First tracked version: normalized exchange model, JSON/HAR import, fixture
export, deterministic sanitization with manual-review reporting, local proxy
capture, fixture comparison, Playwright/MSW generators, and the CLI.
