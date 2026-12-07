# Contributing

Thanks for considering a contribution.

1. Open an issue to discuss substantial changes.
2. Use TypeScript strict mode and keep modules focused.
3. Add tests for behavior changes, especially sanitization and capture.
4. Run `yarn typecheck`, `yarn test`, and `yarn build`.
5. Never include real credentials, personal data, or production captures in fixtures.
6. Do not use npm commands; this repository uses Yarn 4.
7. Do not use a hardcoded fallback for sanitization secrets. Fail closed and document the required configuration.

`yarn typecheck` includes the test suite through `tsconfig.test.json`, so test-only type errors are caught.

All contributions are subject to the MIT license.
