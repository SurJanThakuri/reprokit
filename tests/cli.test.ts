import { spawnSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createTempDir,
  removeTempDir
} from "./helpers.js";

const require = createRequire(import.meta.url);
const tsxCli = require.resolve("tsx/cli");
const cliPath = resolve("src/cli.ts");

interface CliResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

function runCli(
  args: string[],
  cwd: string,
  secret?: string
): CliResult {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env["REPROKIT_SANITIZATION_SECRET"];
  if (secret !== undefined) {
    env["REPROKIT_SANITIZATION_SECRET"] = secret;
  }

  const result = spawnSync(process.execPath, [tsxCli, cliPath, ...args], {
    cwd,
    encoding: "utf8",
    env,
    timeout: 30_000
  });

  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr
  };
}

let directory: string;

beforeEach(async () => {
  directory = await createTempDir();
});

afterEach(async () => {
  await removeTempDir(directory);
});

describe("CLI", () => {
  it("prints useful help", () => {
    const result = runCli(["--help"], directory);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("init");
    expect(result.stdout).toContain("sanitize");
  });

  it("creates a config once and refuses to overwrite it", async () => {
    const first = runCli(["init"], directory);
    expect(first.status).toBe(0);

    const config = JSON.parse(
      await readFile(join(directory, "reprokit.config.json"), "utf8")
    ) as Record<string, unknown>;
    expect(config["output"]).toBe("./fixtures");

    const second = runCli(["init"], directory);
    expect(second.status).toBe(1);
    expect(second.stderr).toContain("CONFIGURATION_ERROR");
    expect(second.stderr).toContain("already exists");
  });

  it("sanitizes a file with an environment secret", async () => {
    await writeFile(
      join(directory, "input.json"),
      JSON.stringify({
        email: "person@example.test",
        password: "super-secret",
        total: 10
      }),
      "utf8"
    );

    const result = runCli(["sanitize", "input.json"], directory, "cli-secret");
    expect(result.status).toBe(0);

    const output = JSON.parse(
      await readFile(join(directory, "input.sanitized.json"), "utf8")
    ) as Record<string, unknown>;
    expect(output["email"]).toMatch(/^user-[a-f0-9]+@example\.test$/);
    expect(output).not.toHaveProperty("password");
    expect(output["total"]).toBe(10);
  });

  it("sanitizes a UTF-8 file with a byte-order mark", async () => {
    await writeFile(
      join(directory, "bom.json"),
      `\uFEFF${JSON.stringify({ email: "person@example.test", total: 1 })}`,
      "utf8"
    );

    const result = runCli(["sanitize", "bom.json"], directory, "cli-secret");
    expect(result.status).toBe(0);

    const output = JSON.parse(
      await readFile(join(directory, "bom.sanitized.json"), "utf8")
    ) as Record<string, unknown>;
    expect(output["email"]).toMatch(/@example\.test$/);
    expect(output["total"]).toBe(1);
  });

  it("fails closed without a deterministic secret and writes nothing", async () => {
    await writeFile(
      join(directory, "input.json"),
      JSON.stringify({ email: "person@example.test" }),
      "utf8"
    );

    const result = runCli(["sanitize", "input.json"], directory);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("requires an explicit secret");

    await expect(
      readFile(join(directory, "input.sanitized.json"), "utf8")
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("refuses to overwrite the input file", async () => {
    const inputPath = join(directory, "input.json");
    const contents = JSON.stringify({ email: "person@example.test" });
    await writeFile(inputPath, contents, "utf8");

    const result = runCli(
      ["sanitize", "input.json", "-o", "input.json"],
      directory,
      "cli-secret"
    );

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Refusing to overwrite");
    expect(await readFile(inputPath, "utf8")).toBe(contents);
  });

  it("honors non-deterministic config without a secret", async () => {
    await writeFile(
      join(directory, "reprokit.config.json"),
      JSON.stringify({ sanitization: { deterministic: false } }),
      "utf8"
    );
    await writeFile(
      join(directory, "input.json"),
      JSON.stringify({ email: "person@example.test" }),
      "utf8"
    );

    const result = runCli(["sanitize", "input.json"], directory);
    expect(result.status).toBe(0);
    expect(result.stderr).toContain("Deterministic");
  });
});
