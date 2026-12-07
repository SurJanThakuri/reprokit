# Security policy

Do not report vulnerabilities in public issues. Until a private security contact is configured, use GitHub's private vulnerability reporting if enabled for the repository.

Never submit real personal data, credentials, authorization headers, cookies, or production API captures in bug reports.

## Current guarantees

- Imported fixtures are validated but are **not** automatically sanitized.
- Import and export reject embedded URL credentials and unsafe fixture IDs.
- Import warnings identify sensitive header names and URL query parameter names without including their values.
- Structured errors do not echo captured payloads or module source code.
- Deterministic sanitization fails closed when no secret is supplied. There is no hardcoded fallback secret.
- Fixture files are written atomically and import size limits are checked before reading.

## Known limitations

- Automatic sensitive-field detection is heuristic and must not be treated as proof of anonymization.
- The sanitizer accepts JSON-compatible values only. It rejects circular references, non-plain objects (such as `Date` or `Map`), unsupported primitives, and input nested deeper than 100 levels instead of silently rewriting or dropping them.
- The sanitizer currently covers field names, email/phone-shaped values, header keys, and explicit rules. URL, cookie, and relationship-aware replacement are planned for Milestone 2.
- Unknown fields and unclassified email-like values are reported for manual review; they are not guaranteed safe.
- HAR import and proxy capture are not implemented yet. Their security requirements are documented in `docs/architecture.md`.
- The npm package is `private` and must not be published until the name and release configuration are reviewed.
