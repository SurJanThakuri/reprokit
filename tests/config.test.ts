import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConfigurationError } from "../src/errors/index.js";
import {
  DEFAULT_LIMITS,
  DEFAULT_PROXY_HOST,
  DEFAULT_PROXY_PORT,
  defineConfig,
  parseConfig
} from "../src/config/config.js";
import {
  findConfigFile,
  loadConfigFile
} from "../src/config/load.js";
import {
  createTempDir,
  removeTempDir
} from "./helpers.js";

let directory: string;

beforeEach(async () => {
  directory = await createTempDir();
});

afterEach(async () => {
  await removeTempDir(directory);
});

describe("configuration", () => {
  it("resolves secure defaults", () => {
    const config = parseConfig();

    expect(config.output).toBe("./fixtures");
    expect(config.sanitization).toEqual({
      enabled: true,
      deterministic: true,
      fields: {},
      headers: {},
      query: {},
      cookies: "token"
    });
    expect(config.sanitization.secret).toBeUndefined();
    expect(config.capture.sources).toEqual(["json", "har", "proxy"]);
    expect(config.capture.proxy).toBeUndefined();
    expect(config.limits).toEqual(DEFAULT_LIMITS);
  });

  it("returns fresh mutable defaults on each parse", () => {
    const first = parseConfig();
    const second = parseConfig();

    first.capture.sources.push("json");
    first.sanitization.fields.email = "email";
    first.sanitization.headers.authorization = "redact";
    first.sanitization.query.access_token = "remove";
    first.limits.maxImportBytes = 1;

    expect(second.capture.sources).toEqual(["json", "har", "proxy"]);
    expect(second.sanitization.fields).toEqual({});
    expect(second.sanitization.headers).toEqual({});
    expect(second.sanitization.query).toEqual({});
    expect(second.limits).toEqual(DEFAULT_LIMITS);
  });

  it("merges partial configuration with defaults", () => {
    const config = parseConfig({
      output: "./captured",
      sanitization: {
        secret: "a-long-random-test-secret",
        fields: { email: "email", password: "remove" }
      },
      capture: {
        sources: ["har"],
        proxy: {
          target: "http://localhost:3000"
        }
      },
      limits: { maxImportBytes: 1024 }
    });

    expect(config.output).toBe("./captured");
    expect(config.sanitization.enabled).toBe(true);
    expect(config.sanitization.fields).toEqual({
      email: "email",
      password: "remove"
    });
    expect(config.sanitization.headers).toEqual({});
    expect(config.sanitization.query).toEqual({});
    expect(config.sanitization.cookies).toBe("token");
    expect(config.capture.proxy).toEqual({
      host: DEFAULT_PROXY_HOST,
      port: DEFAULT_PROXY_PORT,
      target: "http://localhost:3000",
      excludes: [],
      allow: [],
      deny: []
    });
    expect(config.limits.maxImportBytes).toBe(1024);
    expect(config.limits.maxExchangesPerImport).toBe(
      DEFAULT_LIMITS.maxExchangesPerImport
    );
  });

  it("validates header, query, and cookie sanitization rules", () => {
    const config = parseConfig({
      sanitization: {
        headers: { Authorization: "token", "x-custom": "remove" },
        query: { access_token: "remove", email: "email" },
        cookies: "redact"
      }
    });

    expect(config.sanitization.headers).toEqual({
      Authorization: "token",
      "x-custom": "remove"
    });
    expect(config.sanitization.query).toEqual({
      access_token: "remove",
      email: "email"
    });
    expect(config.sanitization.cookies).toBe("redact");

    expect(() =>
      parseConfig({
        sanitization: { cookies: "email" as never }
      })
    ).toThrow(ConfigurationError);
  });

  it("rejects unknown keys so misspelled options do not pass silently", () => {
    try {
      parseConfig({ sanitization: { deterministc: true } });
      throw new Error("Expected configuration failure");
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigurationError);
      const configuration = error as ConfigurationError;
      expect(configuration.details?.["issues"]).toBeDefined();
      expect(configuration.message).toContain("deterministc");
    }
  });

  it("rejects unsafe sanitization field names", () => {
    const input = JSON.parse(
      '{"sanitization":{"fields":{"__proto__":"email"}}}'
    ) as unknown;

    expect(() => parseConfig(input)).toThrow(ConfigurationError);
  });

  it("rejects invalid ports, URLs, and credential-bearing targets", () => {
    expect(() =>
      parseConfig({
        capture: {
          proxy: { target: "http://localhost:3000", port: 70_000 }
        }
      })
    ).toThrow(ConfigurationError);
    expect(() =>
      parseConfig({
        capture: { proxy: { target: "ftp://localhost" } }
      })
    ).toThrow(ConfigurationError);
    expect(() =>
      parseConfig({
        capture: {
          proxy: { target: "http://user:secret@localhost:3000" }
        }
      })
    ).toThrow(ConfigurationError);
  });

  it("rejects non-object and non-plain input instead of applying defaults", () => {
    expect(() => parseConfig(null)).toThrow(ConfigurationError);
    expect(() => parseConfig("config")).toThrow(ConfigurationError);
    expect(() => parseConfig([])).toThrow(ConfigurationError);
    expect(() => parseConfig(new Date())).toThrow(ConfigurationError);
    expect(() => parseConfig(new Map())).toThrow(ConfigurationError);
  });

  it("defineConfig returns its input unchanged", () => {
    const input = { output: "./x" };
    expect(defineConfig(input)).toBe(input);
  });

  it("loads and validates a JSON config file", async () => {
    const path = join(directory, "reprokit.config.json");
    await writeFile(
      path,
      JSON.stringify({
        output: "./from-json",
        sanitization: { deterministic: false }
      }),
      "utf8"
    );

    const config = await loadConfigFile(path);
    expect(config.output).toBe("./from-json");
    expect(config.sanitization.deterministic).toBe(false);
    expect(config.sanitization.enabled).toBe(true);
  });

  it("loads a module config with a default export", async () => {
    const path = join(directory, "reprokit.config.mjs");
    await writeFile(path, 'export default { output: "./from-module" };\n', "utf8");

    const config = await loadConfigFile(path);
    expect(config.output).toBe("./from-module");
  });

  it("loads a module config with a named config export", async () => {
    const path = join(directory, "named.config.mjs");
    await writeFile(path, 'export const config = { output: "./named" };\n', "utf8");

    const config = await loadConfigFile(path);
    expect(config.output).toBe("./named");
  });

  it("finds the first supported config file", async () => {
    expect(await findConfigFile(directory)).toBeUndefined();

    const jsonPath = join(directory, "reprokit.config.json");
    await writeFile(jsonPath, "{}", "utf8");

    expect(await findConfigFile(directory)).toBe(jsonPath);
  });

  it("reports missing and unsupported config files clearly", async () => {
    await expect(
      loadConfigFile(join(directory, "missing.json"))
    ).rejects.toBeInstanceOf(ConfigurationError);

    const yamlPath = join(directory, "reprokit.config.yaml");
    await writeFile(yamlPath, "output: ./fixtures\n", "utf8");
    await expect(loadConfigFile(yamlPath)).rejects.toThrowError(
      /Unsupported config file extension/
    );
  });

  it("rejects invalid JSON without echoing file contents", async () => {
    const path = join(directory, "broken.json");
    await writeFile(path, '{"secret":"do-not-leak-this', "utf8");

    try {
      await loadConfigFile(path);
      throw new Error("Expected config failure");
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigurationError);
      expect((error as Error).message).not.toContain("do-not-leak-this");
    }
  });

  it("rejects modules without a config export", async () => {
    const path = join(directory, "no-export.mjs");
    await writeFile(path, "export const other = 1;\n", "utf8");

    await expect(loadConfigFile(path)).rejects.toThrowError(
      /did not export a configuration/
    );
  });

  it("does not expose a thrown module error message", async () => {
    const path = join(directory, "throws.mjs");
    await writeFile(
      path,
      'throw new Error("secret-from-module");\n',
      "utf8"
    );

    try {
      await loadConfigFile(path);
      throw new Error("Expected config failure");
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigurationError);
      expect((error as Error).message).not.toContain("secret-from-module");
    }
  });
});
