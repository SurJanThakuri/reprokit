# Roadmap / backlog

Status after `v0.1.1`: core capture/sanitize/reproduce flow is shipped (`reprokit-fixtures`, `reprokit` CLI). The items below are backlog, not commitments.

## P0 — correctness / safety

- **HAR/proxy edge-path coverage.** Keep raising branch coverage for `src/capture/har/importer.ts` and `src/capture/proxy/proxy.ts` (redirects, malformed entries, aborts, header edge cases).
- **Sanitizer confidence.** Add opt-in detectors for common token formats (JWT, bearer-like blobs) with conservative review output; keep false-positive risk explicit.

## P1 — product

- **WebSocket/SSE capture.** Design documented in `docs/capture-design.md`. Implement only with explicit limits, redaction, and a separate fixture model.
- **Proxy rules.** Extend URL allow/deny rules with method/header filters and capture-only (forward but do not record) mode.
- **Compare ergonomics.** Improve diff output for very large fixture sets and add machine-readable diff consumers.
- **Fixture metadata.** Optional labels/tags and stable ordering controls for review workflows.

## P2 — developer experience

- **CLI JSON/report output.** Machine-readable report mode for sanitize/import.
- **More examples.** Small app fixtures and replay walkthroughs; keep examples synthetic.
- **Docs site.** Publish docs and threat-model examples.

## Non-goals (for now)

- Claiming anonymization/proof of safety.
- Publishing real captures or secrets.
- Silent fallback secrets or permissive sanitization defaults.
