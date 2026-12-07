import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DuplicateFixtureError,
  ValidationError
} from "../src/errors/index.js";
import {
  createFixtureFile,
  exportJsonFile,
  serializeFixtureFile
} from "../src/capture/json/exporter.js";
import { FIXTURE_FILE_FORMAT, FIXTURE_FILE_VERSION } from "../src/types/index.js";
import type { CapturedExchange } from "../src/types/index.js";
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

describe("JSON fixture export", () => {
  it("writes a normalized fixture envelope with a trailing newline", async () => {
    const target = join(directory, "nested", "fixtures.json");
    const written = await exportJsonFile([makeExchange()], target);
    const contents = await readFile(target, "utf8");
    const parsed = JSON.parse(contents) as Record<string, unknown>;

    expect(written).toBe(target);
    expect(parsed["format"]).toBe(FIXTURE_FILE_FORMAT);
    expect(parsed["version"]).toBe(FIXTURE_FILE_VERSION);
    expect(Array.isArray(parsed["exchanges"])).toBe(true);
    expect(contents.endsWith("\n")).toBe(true);
    expect(parsed["metadata"]).toBeUndefined();
  });

  it("normalizes exchange data in the exported representation", async () => {
    const exchange = makeExchange({
      method: "post",
      requestHeaders: { "Content-Type": "application/json" }
    });

    const file = createFixtureFile([exchange]);
    expect(file.exchanges[0]?.request.method).toBe("POST");
    expect(file.exchanges[0]?.request.headers).toEqual({
      "content-type": "application/json"
    });
    expect(exchange.request.method).toBe("post");
  });

  it("includes metadata only when explicitly requested", () => {
    const file = createFixtureFile([makeExchange()], {
      metadata: { generator: "test-suite" }
    });

    expect(file.metadata).toEqual({ generator: "test-suite" });
  });

  it("rejects invalid export metadata", () => {
    expect(() =>
      createFixtureFile([makeExchange()], {
        metadata: { exportedAt: "not-an-iso-date" }
      })
    ).toThrow(ValidationError);

    expect(() =>
      createFixtureFile([makeExchange()], {
        metadata: { generator: "test", extra: true } as never
      })
    ).toThrow(ValidationError);
  });

  it("serializes deterministically", () => {
    const exchanges = [
      makeExchange(),
      makeExchange({ id: "rk_second", url: "https://api.example.test/other" })
    ];

    expect(serializeFixtureFile(exchanges)).toBe(
      serializeFixtureFile(exchanges)
    );
  });

  it("exports an empty fixture file safely", async () => {
    const target = join(directory, "empty.json");
    await exportJsonFile([], target);
    const parsed = JSON.parse(await readFile(target, "utf8")) as {
      exchanges: unknown[];
    };
    expect(parsed.exchanges).toEqual([]);
  });

  it("rejects invalid exchanges before touching the target", async () => {
    const target = join(directory, "fixtures.json");
    await writeFile(target, "sentinel", "utf8");

    const invalid = {
      ...makeExchange(),
      response: { status: "200" }
    } as unknown as CapturedExchange;

    await expect(exportJsonFile([invalid], target)).rejects.toBeInstanceOf(
      ValidationError
    );
    expect(await readFile(target, "utf8")).toBe("sentinel");
  });

  it("rejects duplicate ids before writing", async () => {
    const target = join(directory, "fixtures.json");

    await expect(
      exportJsonFile([makeExchange(), makeExchange()], target)
    ).rejects.toBeInstanceOf(DuplicateFixtureError);
  });

  it("atomically replaces an existing file and leaves no temporary files", async () => {
    const target = join(directory, "fixtures.json");
    await writeFile(target, "old-content", "utf8");

    await exportJsonFile([makeExchange()], target);

    const contents = await readFile(target, "utf8");
    expect(contents).not.toBe("old-content");
    expect(contents).toContain(FIXTURE_FILE_FORMAT);

    const entries = await readdir(directory);
    expect(entries.filter((entry) => entry.endsWith(".tmp"))).toEqual([]);
  });

  it("supports paths containing spaces and unicode", async () => {
    const target = join(directory, "données fixtures.json");
    await exportJsonFile([makeExchange()], target);
    expect(await readFile(target, "utf8")).toContain(FIXTURE_FILE_FORMAT);
  });
});
