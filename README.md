# ReproKit

> **Status: v0.1.1.** The package is `reprokit-fixtures` and installs a `reprokit` command. See [docs/release.md](./docs/release.md) for the release checklist and [CHANGELOG.md](./CHANGELOG.md) for what changed.

**Capture once. Sanitize safely. Reproduce anywhere.**

ReproKit is an open-source API fixture toolkit. Offline imports and live capture are designed to normalize into one validated exchange model, then export reusable fixtures with conservative sanitization.

## Available today

- A normalized, strictly validated `CapturedExchange` model.
- JSON fixture import/export with a versioned on-disk envelope.
- Stable, content-addressed fixture IDs.
- Duplicate-safe fixture collections with method/URL/status/source filtering.
- Config loading and validation for JSON, `.mjs`, `.js`, `.cjs`, and (where the runtime supports it) `.ts`.
- Atomic fixture writes that cannot leave a partial output file.
- Security warnings for sensitive headers and URL parameter names without logging their values.
- Exchange-aware sanitization for sensitive headers, cookies, and URL query parameters.
- Deterministic pseudonyms shared across related exchanges in one sanitization run.
- Structured manual-review reporting with path-aware `reviewItems`.
- Explicit field, header, query, and cookie rules with `email`, `phone`, `remove`, `redact`, or `token` actions.
- HAR 1.2 import with base64 body decoding, body-size limits, and path-aware malformed-entry reporting.
- Local forwarding proxy capture with explicit target, loopback-only bind, sensitive-header exclusion, and body-size limits.
- Fixture comparison with configurable volatile-field ignores.
- Playwright and MSW code generators.
- CI example workflow.

See [docs/roadmap.md](./docs/roadmap.md) for remaining ideas and [examples/](./examples) for a runnable sample input, its generated sanitized output, and a CI replay workflow template.

## Requirements

- Node.js 22.18+ (the development toolchain, `tsup` 9, requires it)
- Yarn 4

## Install

```bash
npm install --save-dev reprokit-fixtures
# or
yarn add -D reprokit-fixtures
```

The package installs a `reprokit` command (`npx reprokit --help`).

To install from a local build instead:

```bash
yarn build
yarn pack -o reprokit-fixtures.tgz
yarn add -D ./reprokit-fixtures.tgz
```

`yarn verify:package` checks a packed tarball the same way a consumer would, and
[docs/release.md](./docs/release.md) covers publishing.

## Development

```bash
yarn install
yarn typecheck
yarn test
yarn test:coverage
yarn build
```

`yarn typecheck` type-checks both `src` and `tests` through `tsconfig.test.json`. `yarn test:coverage` writes a text summary to the console and an HTML report to the git-ignored `coverage/` directory.

## Compare and generate

```ts
import {
  compareExchanges,
  generateMswHandlers,
  generatePlaywrightTest
} from "reprokit";

const diff = compareExchanges(expected, actual, {
  ignorePaths: ["response.headers.date"]
});

const playwright = generatePlaywrightTest([expected]);
const msw = generateMswHandlers([expected]);
```

`compareExchanges` ignores volatile fields (IDs, timestamps, duration, common request-id/date headers) by default; pass `ignorePaths` / `ignoreHeaderNames` to control this.

## HAR import and proxy capture

```ts
import { importHarFile, startProxyCapture } from "reprokit";

const har = await importHarFile("./recording.har");

const proxy = await startProxyCapture({
  target: "https://api.example.test",
  host: "127.0.0.1",
  port: 8787
});

// Point your client at proxy.url, then stop and inspect captured exchanges.
const exchanges = proxy.exchanges();
await proxy.stop();
```

The proxy requires an explicit target, binds to loopback by default, excludes sensitive headers from persisted captures, and omits bodies above the configured size limit instead of silently truncating them. Oversized bodies are omitted from capture (recorded as an omitted/size-limit marker) but the full request/response is still forwarded; ReproKit never forwards a truncated body. `allow`/`deny` URL rules can restrict which requests are proxied. CONNECT is rejected with `501`; WebSocket upgrades are rejected by default (`501`) with an opt-in tunnel/handshake-capture mode. SSE (`text/event-stream`) responses are forwarded in full and captured as bounded parsed events. See `docs/capture-design.md`.

## Programmatic API

The CLI is installed as `reprokit`; the package itself is `reprokit-fixtures`.

```ts
import { createReproKit } from "reprokit-fixtures";

const reprokit = createReproKit({
  config: {
    sanitization: {
      enabled: true,
      deterministic: true,
      secret: process.env.REPROKIT_SANITIZATION_SECRET
    }
  }
});

const imported = await reprokit.importJson("./fixtures/network.json");
for (const warning of imported.warnings) {
  console.warn(warning.message);
}

const sanitized = reprokit.sanitizeExchanges(imported.exchanges);
for (const item of sanitized.report.reviewItems) {
  console.warn(`${item.path}: ${item.message}`);
}

// A directory receives `fixtures.json`; a path ending in `.json` is used as-is.
const output = await reprokit.exportJson(sanitized.data, "./fixtures/sanitized");
console.log(`Wrote ${output}`);
```

Methods are closures over their configuration and can be destructured safely.

### Sanitizing exchanges

`sanitizeExchange()` handles one exchange; `sanitizeExchanges()` handles a related set with one shared pseudonym mapping, so the same original email, cookie, or token receives the same synthetic value everywhere:

```ts
const result = reprokit.sanitizeExchange(exchange);
console.log(result.report.scannedValues, result.report.transformedValues);
```

`sanitize(data)` remains the generic JSON-only entry point for arbitrary values. The exchange-aware functions also add header, cookie, and URL query rules, then re-validate the result against the exchange schema.

### Building exchanges

```ts
import {
  createFixtureId,
  parseExchange,
  FixtureCollection
} from "reprokit";

const exchange = parseExchange({
  id: createFixtureId({
    method: "GET",
    url: "https://api.example.test/users/1",
    timestamp: "2026-01-02T03:04:05.000Z"
  }),
  timestamp: "2026-01-02T03:04:05.000Z",
  source: "json",
  request: {
    method: "GET",
    url: "https://api.example.test/users/1",
    headers: { accept: "application/json" }
  },
  response: {
    status: 200,
    headers: { "content-type": "application/json" },
    body: { kind: "json", value: { id: 1 } },
    durationMs: 12
  }
});

const collection = new FixtureCollection([exchange]);
```

Validation rejects unknown fields, unsafe IDs, embedded URL credentials, unresolved repeated-header ambiguity, malformed timestamps, and non-JSON values inside JSON bodies. See [docs/data-model.md](./docs/data-model.md).

## Fixture file format

```json
{
  "format": "reprokit.fixtures",
  "version": 1,
  "exchanges": []
}
```

`importJson` accepts this envelope, a bare array of exchanges, or a single exchange object. Unsupported formats and versions fail with a structured error instead of being guessed. The importer enforces file-size and exchange-count limits, detects duplicate IDs, and reports malformed entries by indexed path.

## Configuration

`reprokit init` creates `reprokit.config.json`:

```json
{
  "output": "./fixtures",
  "sanitization": {
    "enabled": true,
    "deterministic": true,
    "fields": {
      "email": "email",
      "phone": "phone",
      "password": "remove",
      "accessToken": "remove",
      "refreshToken": "remove"
    },
    "headers": {},
    "query": {},
    "cookies": "token"
  }
}
```

| Option | Default | Notes |
| --- | --- | --- |
| `output` | `./fixtures` | Default export directory. |
| `sanitization.enabled` | `true` | Disabling it causes the CLI to refuse to write a file that appears sanitized. |
| `sanitization.deterministic` | `true` | Requires an explicit `secret`. |
| `sanitization.secret` | none | Prefer `REPROKIT_SANITIZATION_SECRET`; never commit it. |
| `sanitization.fields` | `{}` | JSON key rules: `email`, `phone`, `token`, `remove`, or `redact`. |
| `sanitization.headers` | `{}` | Header-name rules, matched case-insensitively. |
| `sanitization.query` | `{}` | URL query-parameter rules, matched exactly. |
| `sanitization.cookies` | `token` | How `Cookie` and `Set-Cookie` values are treated: `token`, `redact`, or `remove`. |
| `capture.sources` | all three | `json`, `har`, `proxy`. |
| `capture.proxy.host` | `127.0.0.1` | Loopback by default when proxy capture lands. |
| `capture.proxy.port` | `8787` | |
| `limits.maxImportBytes` | 25 MiB | Checked before reading a JSON fixture. |
| `limits.maxExchangesPerImport` | 10,000 | |
| `limits.maxBodyBytes` | 10 MiB | Reserved for HAR/proxy capture. |

Unknown configuration keys are rejected so a misspelled security option cannot silently fall back to a permissive default. Configuration is loaded with `loadConfigFile()` or discovered with `findConfigFile()`.

## CLI

```powershell
yarn build
node ./dist/cli.js --help

node ./dist/cli.js init
node ./dist/cli.js import ./recording.har -o ./fixtures/normalized.json
node ./dist/cli.js fixtures ./fixtures/normalized.json --method GET
node ./dist/cli.js compare ./fixtures/expected.json ./fixtures/actual.json --json
$env:REPROKIT_SANITIZATION_SECRET = "<long-random-secret>"
node ./dist/cli.js sanitize ./fixtures/normalized.json
```

- `init` creates `reprokit.config.json` and never overwrites an existing config.
- `import` normalizes JSON fixtures or HAR recordings into a validated ReproKit fixture envelope.
- `fixtures` lists/filter exchanges (`--method`, `--url`, `--status`, `--source`, `--json`).
- `compare` reports structural differences (exit code 1 when different; `--ignore` accepts comma-separated paths; `--match index|id|request` controls pairing, default `index`).
- `sanitize` writes atomically, refuses to overwrite its input, honors config limits and rules, and requires a secret in deterministic mode. Fixture inputs are sanitized with header/cookie/query rules and written as a validated fixture envelope. HAR inputs are imported and sanitized through the exchange-aware pipeline, then written as a validated fixture envelope. Other JSON uses the generic field pipeline.

## Security model

Capture is opt-in. Imported fixtures are **not** sanitized automatically; import warnings only identify risky header names and query parameter names. Automatic field detection is heuristic and is not proof of anonymization.

Exchange-aware sanitization covers JSON bodies, sensitive headers, cookies (including each `Set-Cookie` value while preserving attributes), and URL query parameters. Values without a rule are left unchanged and surfaced through `report.reviewItems` for manual review; review items contain paths and reasons, never the original values. Always review the report before sharing fixtures.

Deterministic pseudonymization requires a secret supplied through configuration or `REPROKIT_SANITIZATION_SECRET`. Without one it fails closed. There is no hardcoded fallback. The secret is never written to fixtures or reports.

The sanitizer accepts JSON-compatible values only. Circular references, non-plain objects, unsupported primitives, and input nested more than 100 levels deep are rejected instead of being silently rewritten or dropped. Config and CLI JSON inputs accept an optional UTF-8 byte-order mark.

See [SECURITY.md](./SECURITY.md) for limitations and reporting guidance.

## Documentation

- [Architecture](./docs/architecture.md)
- [Normalized data model](./docs/data-model.md)
- [Roadmap](./docs/roadmap.md)
- [Contributing](./CONTRIBUTING.md)

## License

MIT. See [LICENSE](./LICENSE).
