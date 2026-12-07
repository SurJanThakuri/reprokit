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

  it("imports and sanitizes exchanges with a configured secret", async () => {
    const path = join(directory, "input.json");
    await writeFile(
      path,
      JSON.stringify([
        makeExchange({
          requestHeaders: {
            authorization: "Bearer should-not-survive"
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
    const body = exchange?.response.body;
    expect(body?.kind).toBe("json");
    if (body?.kind === "json") {
      expect(body.value).toMatchObject({ id: 1 });
      expect(JSON.stringify(body.value)).not.toContain("person@example.test");
      expect(JSON.stringify(body.value)).not.toContain("secret");
    }
    expect(result.importWarnings).toHaveLength(1);
    expect(result.report.warnings.length).toBeGreaterThan(0);
  });

  it("rejects invalid configuration at construction time", () => {
    expect(() =>
      createReproKit({ config: { unexpected: true } as never })
    ).toThrow(ConfigurationError);
  });
});
