# Release checklist

The package is named `reprokit-fixtures` but is still marked `"private": true`,
so publishing is blocked on purpose. Work through this list in order.

## 1. Decide to publish

- [ ] Confirm the package name is still available: `npm view reprokit-fixtures`
- [ ] Pick the version and update `package.json` (the project is pre-1.0; expect
      breaking changes between minor versions)
- [ ] Move the relevant `CHANGELOG.md` entries out of `[Unreleased]`
- [ ] Remove `"private": true` from `package.json`

Nothing else in the repository needs editing; `prepack` rebuilds `dist/`.

## 2. Verify locally

```bash
yarn install --immutable
yarn typecheck
yarn test
yarn npm audit --all --recursive
yarn build
yarn pack -o reprokit-fixtures.tgz
yarn verify:package reprokit-fixtures.tgz
```

`yarn verify:package` installs the tarball into a temporary consumer project and
checks the shipped files, the `reprokit` command, and the library entry point.

## 3. Publish

- [ ] Add an npm automation token as the `NPM_TOKEN` repository secret
- [ ] Tag the commit: `git tag v0.1.0 && git push origin v0.1.0`
- [ ] The `Release` workflow verifies the tag and attaches the tarball to a draft
      GitHub release
- [ ] Publish with `YARN_NPM_AUTH_TOKEN=<token> yarn npm publish --access public`
- [ ] Confirm the install works from a clean directory:
      `npm install reprokit-fixtures` and `npx reprokit --help`

Publishing is intentionally manual. The workflow never publishes on its own, so
a mistyped tag cannot push a release to the registry.

## 4. After publishing

- [ ] Check the npm page renders `README.md` and links to `examples/`
- [ ] Create the GitHub release from the draft
- [ ] Record any follow-up work in `docs/roadmap.md`

## Known caveats to state in release notes

- Sanitization is heuristic: review exports before sharing them, and treat the
  absence of a warning as inconclusive (`SECURITY.md`).
- The proxy is loopback-only, has no authentication, and rejects oversized
  request bodies with `413` instead of forwarding them.
- No `CONNECT` tunneling or WebSocket/SSE capture yet.
