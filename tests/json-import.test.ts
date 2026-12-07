import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CaptureError,
  ConfigurationError,
  DuplicateFixtureError,
  LimitExceededError,
  ValidationError
} from "../src/errors/index.js";
import {
  importJsonFile,
  importJsonValue
} from "../src/capture/json/importer.js";
import { FIXTURE_FILE_FORMAT, FIXTURE_FILE_VERSION } from "../src/types/index.js";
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

async function writeJson(name: string, value: unknown): Promise<string> {
  const path = join(directory, name);
  await writeFile(path, JSON.stringify(value), "utf8");
  return path;
}

function envelope(exchanges: unknown[]): unknown {
  return {
    format: FIXTURE_FILE_FORMAT,
    version: FIXTURE_FILE_VERSION,
    exchanges
  };
}

describe("JSON fixture import", () => {
  it("imports a fixture envelope from disk", async () => {
    const exchange = makeExchange();
    const path = await writeJson("fixtures.json", envelope([exchange]));

    const result = await importJsonFile(path);

    expect(result.exchanges).toEqual([exchange]);
    expect(result.sourcePath).toBe(resolve(path));
    expect(result.warnings).toEqual([]);
  });

  it("imports a bare array and a single exchange", async () => {
    const exchange = makeExchange();
    const arrayResult = await importJsonFile(
      await writeJson("array.json", [exchange])
    );
    expect(arrayResult.exchanges).toHaveLength(1);

    const singleResult = await importJsonFile(
      await writeJson("single.json", exchange)
    );
    expect(singleResult.exchanges).toEqual([exchange]);
  });

  it("preserves envelope metadata", async () => {
    const path = await writeJson("metadata.json", {
      format: FIXTURE_FILE_FORMAT,
      version: FIXTURE_FILE_VERSION,
      metadata: { generator: "test", exportedAt: "2026-01-01T00:00:00.000Z" },
      exchanges: [makeExchange()]
    });

    const result = await importJsonFile(path);
    expect(result.exchanges).toHaveLength(1);
  });

  it("handles empty fixtures with a warning", async () => {
    const result = await importJsonFile(
      await writeJson("empty.json", envelope([]))
    );

    expect(result.exchanges).toEqual([]);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]?.code).toBe("EMPTY_FIXTURE");
  });

  it("normalizes methods and headers during import", async () => {
    const exchange = {
      ...makeExchange(),
      request: {
        method: "get",
        url: "https://api.example.test/users",
        headers: { "X-Request-Id": "abc" }
      }
    };

    const result = await importJsonValue(exchange);
    expect(result.exchanges[0]?.request.method).toBe("GET");
    expect(result.exchanges[0]?.request.headers).toEqual({
      "x-request-id": "abc"
    });
  });

  it("rejects unsupported, missing, and unknown formats", () => {
    expect(() =>
      importJsonValue({ format: "postman", version: 1, exchanges: [] })
    ).toThrowError(expect.objectContaining({ code: "UNSUPPORTED_FIXTURE_FORMAT" }));

    expect(() =>
      importJsonValue({ exchanges: [] })
    ).toThrowError(expect.objectContaining({ code: "MISSING_FIXTURE_FORMAT" }));

    expect(() => importJsonValue({ hello: "world" })).toThrowError(
      expect.objectContaining({ code: "UNSUPPORTED_FIXTURE_SHAPE" })
    );

    expect(() =>
      importJsonValue({
        format: FIXTURE_FILE_FORMAT,
        version: 2,
        exchanges: [makeExchange()]
      })
    ).toThrowError(expect.objectContaining({ code: "UNSUPPORTED_FIXTURE_VERSION" }));
  });

  it("reports incomplete exchange objects clearly", () => {
    expect(() =>
      importJsonValue({ request: { method: "GET" } })
    ).toThrowError(expect.objectContaining({ code: "INCOMPLETE_EXCHANGE" }));
  });

  it("reports indexed validation errors", () => {
    try {
      importJsonValue([
        makeExchange(),
        { ...makeExchange(), id: "valid_id", response: { status: 999 } }
      ]);
      throw new Error("Expected validation to fail");
    } catch (error) {
      expect(error).toBeInstanceOf(ValidationError);
      const validation = error as ValidationError;
      expect(
        validation.issues.some((issue) =>
          issue.path.join(".").startsWith("exchanges[1]")
        )
      ).toBe(true);
    }
  });

  it("rejects duplicate fixture ids without dropping either entry", () => {
    expect(() =>
      importJsonValue([makeExchange(), makeExchange()])
    ).toThrow(DuplicateFixtureError);
  });

  it("enforces the exchange count limit on parsed values", () => {
    expect(() =>
      importJsonValue([makeExchange(), makeExchange({ id: "rk_second" })], {
        maxExchanges: 1
      })
    ).toThrow(LimitExceededError);
  });

  it("validates import limit options", () => {
    expect(() => importJsonValue([], { maxExchanges: 0 })).toThrow(
      ConfigurationError
    );
  });

  it("checks file size before parsing", async () => {
    const path = await writeJson("large.json", envelope([makeExchange()]));
    await expect(importJsonFile(path, { maxBytes: 5 })).rejects.toBeInstanceOf(
      LimitExceededError
    );
  });

  it("supports a UTF-8 BOM", async () => {
    const path = join(directory, "bom.json");
    await writeFile(
      path,
      `\uFEFF${JSON.stringify(envelope([makeExchange()]))}`,
      "utf8"
    );

    const result = await importJsonFile(path);
    expect(result.exchanges).toHaveLength(1);
  });

  it("does not echo sensitive content in invalid JSON errors", async () => {
    const path = join(directory, "broken.json");
    await writeFile(path, '{"password":"super-secret-value', "utf8");

    try {
      await importJsonFile(path);
      throw new Error("Expected parse failure");
    } catch (error) {
      expect(error).toBeInstanceOf(CaptureError);
      expect((error as Error).message).not.toContain("super-secret-value");
    }
  });

  it("reports missing files and directories as import errors", async () => {
    await expect(
      importJsonFile(join(directory, "missing.json"))
    ).rejects.toMatchObject({ code: "IMPORT_FILE_UNREADABLE" });

    const subdirectory = join(directory, "nested");
    await mkdir(subdirectory);
    await expect(importJsonFile(subdirectory)).rejects.toMatchObject({
      code: "IMPORT_NOT_A_FILE"
    });
  });

  it("warns about sensitive headers without leaking values", () => {
    const exchange = makeExchange({
      requestHeaders: {
        authorization: "Bearer super-secret-token-value",
        "x-api-key": "sk-live-do-not-print"
      },
      responseHeaders: {
        "set-cookie": ["session=another-secret; Path=/"]
      }
    });

    const result = importJsonValue(exchange);
    const messages = result.warnings.map((warning) => warning.message).join("\n");

    expect(messages).toContain("authorization");
    expect(messages).toContain("set-cookie");
    expect(messages).not.toContain("super-secret-token-value");
    expect(messages).not.toContain("sk-live-do-not-print");
    expect(messages).not.toContain("another-secret");
  });

  it("warns about sensitive query parameter names without leaking values", () => {
    const result = importJsonValue(
      makeExchange({
        url: "https://api.example.test/users?access_token=my-private-token&page=1"
      })
    );

    const messages = result.warnings.map((warning) => warning.message).join("\n");
    expect(messages).toContain("access_token");
    expect(messages).not.toContain("my-private-token");
  });

  it("rejects case-colliding headers", () => {
    expect(() =>
      importJsonValue({
        ...makeExchange(),
        request: {
          method: "GET",
          url: "https://api.example.test/",
          headers: {
            "Content-Type": "application/json",
            "content-type": "text/plain"
          }
        }
      })
    ).toThrow(ValidationError);
  });
});
