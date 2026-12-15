# Contributing

Thanks for contributing to ReproKit.

## Ground rules

- **No real secrets or personal data.** Never commit production captures, tokens, cookies, or customer payloads. Use synthetic fixtures.
- **Fail closed.** Sanitization and capture must not silently weaken safety. Missing secrets/config should error with actionable guidance.
- **Deterministic tests.** Do not add timing-sensitive or environment-dependent assertions without a clear reason.
- **Yarn only.** This repository uses Yarn 4 (`yarn@4.18.0`). Do not use npm commands in the repo.
- **Small, reviewable changes.** Preserve the normalized exchange model and existing CLI behavior unless the change is intentional and documented.

## Development setup

Requirements: Node.js 22.18+ and Yarn 4 (Corepack).

```bash
yarn install
yarn typecheck
yarn test
yarn test:coverage
yarn build
```

Useful commands:

```bash
yarn dev -- --help          # run CLI from source
yarn examples:build         # regenerate committed example output
yarn pack -o reprokit-fixtures.tgz
yarn verify:package reprokit-fixtures.tgz
```

`yarn typecheck` checks `src/`, `tests/`, and `scripts/` via `tsconfig.test.json`.

## What to include in a PR

- A focused problem statement (issue link if one exists).
- Tests for behavior changes, especially sanitization, capture, import/export, and CLI output.
- Doc updates when user-visible behavior changes (`README.md`, `docs/`, `CHANGELOG.md` as appropriate).
- No unrelated refactors.

## Safety-sensitive areas

Changes here need extra care and explicit tests:

- `src/sanitizer/` — redaction/tokenization rules, review reporting, secret handling.
- `src/capture/` and `src/capture/proxy/` — body limits, header exclusion, forwarding behavior, loopback assumptions.
- `src/cli.ts` — exit codes, file overwrite behavior, JSON/error output.
- `examples/` — keep synthetic; regenerate with `yarn examples:build`.

## Reporting security issues

Do not open a public issue for a vulnerability. See [SECURITY.md](./SECURITY.md).

## License

By contributing, you agree that your contributions are licensed under the MIT License.
