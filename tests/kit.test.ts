import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ConfigurationError,
  LimitExceededError
} from "../src/errors/index.js";
import {
  createReproKit,
  resolveJsonOutputPath
} from "../src/engine/kit.js";
import { FIXTURE_FILE_FORMAT } from "../src/types/index.js";
import {
  createTempDir,
  makeExchange,
  removeTempDir
} from "./helpers.js";

let directory: string;

beforeEach(async () => {
  directory = await createTempDir();
});

afterEach(async () => {
  await removeTempDir(directory);
});

describe("createReproKit", () => {
  it("resolves configuration and exposes it read-only by convention", () => {
    const reprokit = createReproKit();
    expect(reprokit.config.output).toBe("./fixtures");
    expect(reprokit.config.sanitization.enabled).toBe(true);
  });

  it("works when methods are destructured", async () => {
    const { importJsonValue, exportJson, sanitize } = createReproKit({
      config: { sanitization: { secret: "destructured-secret" } }
    });

    expect(importJsonValue([makeExchange()]).exchanges).toHaveLength(1);
    expect(sanitize({ email: "person@example.test" }).data.email).toMatch(
      /@example\.test$/
    );
    const output = await exportJson([makeExchange()], join(directory, "out"));
    expect(output).toBe(join(directory, "out", "fixtures.json"));
  });

  it("imports JSON through the public instance API", async () => {
    const path = join(directory, "input.json");
    await writeFile(
      path,
      JSON.stringify({
        format: FIXTURE_FILE_FORMAT,
        version: 1,
        exchanges: [makeExchange()]
      }),
      "utf8"
    );

    const result = await createReproKit().importJson(path);
    expect(result.exchanges).toHaveLength(1);
    expect(result.sourcePath).toBe(path);
  });

  it("applies configured import size limits", async () => {
    const path = join(directory, "input.json");
    await writeFile(path, "[]", "utf8");

    const reprokit = createReproKit({
      config: { limits: { maxImportBytes: 1 } }
    });

    await expect(reprokit.importJson(path)).rejects.toBeInstanceOf(
      LimitExceededError
    );
  });

  it("uses configured exchange limits for in-memory imports", () => {
    const reprokit = createReproKit({
      config: { limits: { maxExchangesPerImport: 1 } }
    });

    expect(() =>
      reprokit.importJsonValue([
        makeExchange(),
        makeExchange({ id: "rk_second" })
      ])
    ).toThrow(LimitExceededError);
  });

  it("exports to a directory or an explicit .json path", async () => {
    const reprokit = createReproKit();
    const directoryOutput = await reprokit.exportJson(
      [makeExchange()],
      join(directory, "fixtures")
    );
    const fileOutput = await reprokit.exportJson(
      [makeExchange()],
      join(directory, "explicit.json")
    );

    expect(directoryOutput).toBe(join(directory, "fixtures", "fixtures.json"));
    expect(fileOutput).toBe(join(directory, "explicit.json"));
    expect(await readFile(directoryOutput, "utf8")).toContain(FIXTURE_FILE_FORMAT);
    expect(await readFile(fileOutput, "utf8")).toContain(FIXTURE_FILE_FORMAT);
  });

  it("resolves output paths predictably", () => {
    expect(resolveJsonOutputPath(join(directory, "fixtures"))).toBe(
      join(directory, "fixtures", "fixtures.json")
    );
    expect(resolveJsonOutputPath(join(directory, "fixtures.JSON"))).toBe(
      join(directory, "fixtures.JSON")
    );
  });

  it("returns unchanged data when sanitization is disabled", () => {
    const reprokit = createReproKit({
      config: { sanitization: { enabled: false } }
    });
    const input = { email: "person@example.test" };
    const result = reprokit.sanitize(input);

    expect(result.data).toBe(input);
    expect(result.report.transformedValues).toBe(0);
    expect(result.report.warnings.join(" ")).toContain("disabled");
  });

  it("requires a secret for deterministic sanitization", () => {
    const reprokit = createReproKit();
    expect(() => reprokit.sanitize({ email: "person@example.test" })).toThrow(
      ConfigurationError
    );
  });

  it("supports explicitly non-deterministic sanitization without a secret", () => {
    const reprokit = createReproKit({
      config: { sanitization: { deterministic: false } }
    });
    const result = reprokit.sanitize({ email: "person@example.test" });

    expect(result.data.email).toMatch(/@example\.test$/);
    expect(result.report.warnings.join(" ")).toContain("Deterministic");
  });

  it("sanitizes exchanges through the public instance API", () => {
    const reprokit = createReproKit({
      config: { sanitization: { secret: "public-exchange-secret" } }
    });

    const result = reprokit.sanitizeExchange(
      makeExchange({
        url: "https://api.example.test/users?access_token=secret-token"
      })
    );

    expect(result.data.request.url).not.toContain("secret-token");
    expect(new URL(result.data.request.url).searchParams.get("access_token")).toBe(
      "[REDACTED]"
    );
  });

  it("applies configured header, query, and cookie rules", () => {
    const reprokit = createReproKit({
      config: {
        sanitization: {
          secret: "configured-rules-secret",
          headers: { authorization: "token", "x-trace-id": "remove" },
          query: { utm_source: "remove", contact: "email" },
          cookies: "redact"
        }
      }
    });

    const result = reprokit.sanitizeExchange(
      makeExchange({
        url:
          "https://api.example.test/users" +
          "?utm_source=newsletter&contact=person%40example.com&keep=1",
        requestHeaders: {
          authorization: "Bearer header-secret",
          "x-trace-id": "trace-value",
          cookie: "session=cookie-secret"
        },
        responseHeaders: {
          "set-cookie": "session=cookie-secret; Path=/; HttpOnly"
        }
      })
    );

    const url = new URL(result.data.request.url);
    expect(url.searchParams.has("utm_source")).toBe(false);
    expect(url.searchParams.get("contact")).toMatch(/@example\.test$/);
    expect(url.searchParams.get("keep")).toBe("1");
    expect(result.data.request.headers["authorization"]).toMatch(
      /^tok_[a-f0-9]{12}$/
    );
    expect(result.data.request.headers).not.toHaveProperty("x-trace-id");
    expect(result.data.request.headers["cookie"]).toBe("[REDACTED]");
    expect(result.data.response.headers["set-cookie"]).toBe("[REDACTED]");
  });

  it("imports and sanitizes exchanges with a configured secret", async () => {
    const path = join(directory, "input.json");
    await writeFile(
      path,
      JSON.stringify([
        makeExchange({
          url: "https://api.example.test/users?access_token=query-secret",
          requestHeaders: {
            authorization: "Bearer should-not-survive",
            cookie: "session=cookie-secret"
          },
          responseBody: {
            kind: "json",
            value: {
              id: 1,
              email: "person@example.test",
              password: "secret"
            }
          }
        })
      ]),
      "utf8"
    );

    const reprokit = createReproKit({
      config: { sanitization: { secret: "integration-test-secret" } }
    });
    const result = await reprokit.importAndSanitize(path);
    const exchange = result.data[0];

    expect(exchange?.request.headers["authorization"]).toBe("[REDACTED]");
    expect(exchange?.request.headers["cookie"]).not.toContain("cookie-secret");
    expect(exchange?.request.url).not.toContain("query-secret");
    const sanitizedUrl = new URL(exchange?.request.url ?? "");
    expect(sanitizedUrl.searchParams.get("access_token")).toBe("[REDACTED]");
    const body = exchange?.response.body;
    expect(body?.kind).toBe("json");
    if (body?.kind === "json") {
      expect(body.value).toMatchObject({ id: 1 });
      expect(JSON.stringify(body.value)).not.toContain("person@example.test");
      expect(JSON.stringify(body.value)).not.toContain("secret");
    }
    expect(result.importWarnings).toHaveLength(2);
    expect(result.report.warnings.length).toBeGreaterThan(0);
  });

  it("rejects invalid configuration at construction time", () => {
    expect(() =>
      createReproKit({ config: { unexpected: true } as never })
    ).toThrow(ConfigurationError);
  });
});
