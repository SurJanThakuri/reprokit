# Roadmap / backlog

Status after `v0.1.0`: core capture/sanitize/reproduce flow is shipped (`reprokit-fixtures`, `reprokit` CLI). The items below are backlog, not commitments.

## P0 — correctness / safety

- **Proxy request-body policy redesign.** Oversized request bodies are currently rejected with `413` (safe: no truncation, no unbounded buffering). Decide and implement a bounded streaming mode that can forward while still recording an omitted/redacted body marker.
- **HAR/proxy edge-path coverage.** Raise branch coverage for `src/capture/har/importer.ts` and `src/capture/proxy/proxy.ts` (redirects, malformed entries, aborts, header edge cases).
- **Sanitizer confidence.** Add opt-in detectors for common token formats (JWT, bearer-like blobs) with conservative review output; keep false-positive risk explicit.

## P1 — product

- **Compare ergonomics.** Decide whether `--match id|request` should be more discoverable/default in some flows; keep index mode for positional diffs. Improve diff output for large fixtures.
- **Proxy capture scope.** Evaluate CONNECT tunneling, WebSocket, and SSE. If unsupported, keep failing clearly; if supported, define redaction/size limits first.
- **Capture filters.** URL/method/header exclusion rules for proxy capture (allowlist/denylist) to reduce accidental sensitive capture.
- **Fixture metadata.** Optional labels/tags and stable ordering controls for review workflows.

## P2 — developer experience

- **CLI JSON/report output.** Machine-readable report mode for sanitize/compare/import.
- **More adapters/examples.** Playwright/MSW examples against a small real app fixture set; keep examples synthetic.
- **Docs.** Threat-model examples, “what sanitization does not guarantee”, and a release troubleshooting guide.

## Non-goals (for now)

- Claiming anonymization/proof of safety.
- Publishing real captures or secrets.
- Silent fallback secrets or permissive sanitization defaults.
