# Security policy

Do not report vulnerabilities in public issues. Until a private security contact is configured, use GitHub's private vulnerability reporting if enabled for the repository.

Never submit real personal data, credentials, authorization headers, cookies, or production API captures in bug reports.

## Current guarantees

- Imported fixtures are validated but are **not** automatically sanitized.
- Import and export reject embedded URL credentials and unsafe fixture IDs.
- Import warnings identify sensitive header names and URL query parameter names without including their values.
- Structured errors do not echo captured payloads or module source code.
- Deterministic sanitization fails closed when no secret is supplied. There is no hardcoded fallback secret.
- Exchange-aware sanitization rewrites sensitive headers, cookies, and URL query parameters; unmatched values are reported for manual review instead of being dropped.
- Review items expose only paths and reasons, never original values or the sanitization secret.
- Fixture files are written atomically and import size limits are checked before reading.

## Known limitations

- Automatic sensitive-field detection is heuristic and must not be treated as proof of anonymization.
- The generic sanitizer accepts JSON-compatible values only. It rejects circular references, non-plain objects (such as `Date` or `Map`), unsupported primitives, and input nested deeper than 100 levels instead of silently rewriting or dropping them.
- Header and query detection uses name-based heuristics. A secret stored under an unrecognized name will be reported for review, not rewritten. Configure rules explicitly for non-standard fields.
- Cookie value handling preserves names and `Set-Cookie` attributes. Malformed cookie segments are redacted rather than exported verbatim, but cookie parsing is not a full RFC 6265 implementation.
- Values embedded in free-text bodies are reported for review; the sanitizer does not rewrite unstructured text.
- Sanitization does not encrypt or verify fixtures. Anyone with the fixture file and the ability to correlate values can inspect the synthetic output.
- HAR import is offline and validates/normalizes entries, but malformed or sensitive captured content can still be present in source HAR files; review warnings and sanitize before sharing.
- Proxy capture excludes common sensitive headers from persisted exchanges by default, but it does not prove a capture is safe. Review and sanitize before sharing.
- Proxy capture is local-loopback by default and requires an explicit target. Do not expose it to untrusted networks.
- Proxy request bodies larger than `maxBodyBytes` are rejected with `413` and are not forwarded upstream (safety policy to avoid truncated forwarding/unbounded buffering). Oversized response bodies are omitted from capture but still forwarded to the client.
- Pattern detection is conservative and heuristic. Embedded emails/phones/credentials in arbitrary strings may be reported for manual review, but absence of a report is not proof that data is safe.
- The npm package is `private` and must not be published until the name and release configuration are reviewed.
