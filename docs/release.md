# Release checklist

`reprokit-fixtures` publishes from a version tag via GitHub Actions trusted
publishing (OIDC). No long-lived npm token is required.

## 1. Prepare the release

- [ ] Confirm the name/version: `npm view reprokit-fixtures version`
- [ ] Bump `version` in `package.json` (pre-1.0: expect breaking changes in minors)
- [ ] Update `CHANGELOG.md` with the release date and user-visible changes
- [ ] Update README status/version line if needed
- [ ] Make sure `package.json` is publishable (no `"private": true`)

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

- [ ] Confirm npm Trusted Publisher is configured for `SurJanThakuri/reprokit`,
      workflow `release.yml` (npm package settings -> Trusted Publisher)
- [ ] Commit and push `main`
- [ ] Tag and push: `git tag vX.Y.Z && git push origin vX.Y.Z`
- [ ] The `Release` workflow verifies the tag matches `package.json`, runs the
      full gate, publishes to npm with provenance (OIDC), and drafts a GitHub
      release with the verified tarball

The publish gate is the version tag. Do not push a version tag until the commit
is ready to ship.

## 4. After publishing

- [ ] Confirm: `npm view reprokit-fixtures version` and `npx reprokit --help`
- [ ] Check the npm page renders `README.md` and links to `examples/`
- [ ] Publish the draft GitHub release
- [ ] Record any follow-up work in `docs/roadmap.md`

## Known caveats to state in release notes

- Sanitization is heuristic: review exports before sharing them, and treat the
  absence of a warning as inconclusive (`SECURITY.md`).
- The proxy is loopback-only and has no authentication. Oversized bodies are
  omitted from capture but forwarded in full (never truncated).
- No `CONNECT` tunneling or WebSocket/SSE capture; those upgrades are rejected.
