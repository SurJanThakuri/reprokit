# Examples

| File | Purpose |
| --- | --- |
| `sample-response.json` | Fake API response used as sanitizer input. Contains no real data. |
| `sample-response.sanitized.json` | Generated output of `yarn examples:build`. Do not hand-edit. |
| `proxy-demo.mjs` | Local proxy capture demo (run after `yarn build`). |
| `ci-replay.yml` | Template GitHub Actions workflow that sanitizes fixtures and replays them in CI. |

## Proxy demo

```bash
yarn build
node examples/proxy-demo.mjs
```

Starts a local upstream and proxy, makes one synthetic request, and prints the captured exchange.

## Regenerating the sanitized sample

```bash
yarn examples:build
```

That command reads `sample-response.json`, sanitizes it, and rewrites
`sample-response.sanitized.json`. `tests/examples.test.ts` fails if the committed
file does not match fresh output, so update both together:

```bash
yarn examples:build && yarn test
```

## Why the sanitized sample is deterministic

Pseudonyms are HMAC-derived, so they change with the sanitization secret. A real
capture secret would make the committed file impossible to reproduce and would
leak the secret through the fixture. `scripts/build-examples.ts` therefore uses a
fixed, public, explicitly non-secret value (`reprokit-example-only-not-a-real-secret`)
that exists only to render this example.

That constant is not a fallback for real use: the CLI and the library still fail
closed when no secret is supplied in deterministic mode, and the example secret
appears nowhere outside the example build script.
