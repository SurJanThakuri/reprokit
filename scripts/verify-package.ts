import { spawnSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

/**
 * Verify a packed tarball the way a consumer would receive it.
 *
 * Usage: yarn verify:package <path-to-tarball>
 *
 * Fails when the archive is missing expected files, when the `bin` entry does
 * not run, or when the published entry point cannot be imported.
 */

const expectedFiles = [
  "LICENSE",
  "README.md",
  "SECURITY.md",
  "CHANGELOG.md",
  "package.json",
  "dist/cli.js",
  "dist/index.js",
  "dist/index.d.ts",
  "docs/architecture.md",
  "docs/data-model.md",
  "examples/README.md",
  "examples/sample-response.json",
  "examples/sample-response.sanitized.json"
];

function fail(message: string): never {
  throw new Error(`Package verification failed: ${message}`);
}

function run(command: string, args: readonly string[], cwd: string): string {
  const result = spawnSync(command, [...args], {
    cwd,
    encoding: "utf8"
  });
  if (result.status !== 0) {
    fail(
      `${command} ${args.join(" ")} exited with ${result.status ?? "null"}\n` +
        `${result.stdout ?? ""}${result.stderr ?? ""}`
    );
  }
  return result.stdout ?? "";
}

async function main(): Promise<void> {
  const archiveArgument = process.argv[2];
  if (archiveArgument === undefined || archiveArgument === "") {
    fail("expected a tarball path, for example `yarn verify:package reprokit-fixtures.tgz`");
  }
  const archive = resolve(archiveArgument);
  const archiveStats = await stat(archive).catch(() => undefined);
  if (archiveStats === undefined || !archiveStats.isFile()) {
    fail(`tarball not found at ${archive}`);
  }

  const work = await mkdtemp(join(tmpdir(), "reprokit-verify-"));
  try {
    const consumer = join(work, "consumer");
    await mkdir(consumer);
    // A manifest makes npm treat this directory as the install root. Without it,
    // npm walks up the tree and can find an unrelated project above %TEMP%.
    await writeFile(
      join(consumer, "package.json"),
      `${JSON.stringify({ name: "consumer", version: "0.0.0", private: true }, null, 2)}\n`,
      "utf8"
    );
    // Copy into the consumer so install arguments never contain spaces.
    await copyFile(archive, join(consumer, "package.tgz"));
    const npmArgs = [
      "install",
      "package.tgz",
      "--no-audit",
      "--no-fund",
      "--ignore-scripts",
      "--loglevel",
      "error"
    ];
    if (process.platform === "win32") {
      // `npm.cmd` needs a shell; cmd.exe keeps argument passing explicit.
      run("cmd.exe", ["/c", "npm", ...npmArgs], consumer);
    } else {
      run("npm", npmArgs, consumer);
    }

    const installed = join(consumer, "node_modules", "reprokit-fixtures");
    for (const relativePath of expectedFiles) {
      const fileStats = await stat(join(installed, relativePath)).catch(() => undefined);
      if (fileStats === undefined || !fileStats.isFile()) {
        fail(`archive is missing ${relativePath}`);
      }
    }

    const manifest = JSON.parse(
      await readFile(join(installed, "package.json"), "utf8")
    ) as { name?: string; bin?: Record<string, string> };
    if (manifest.name !== "reprokit-fixtures") {
      fail(`unexpected package name "${manifest.name ?? ""}"`);
    }
    if (manifest.bin?.["reprokit"] !== "./dist/cli.js") {
      fail("bin entry must expose the `reprokit` command from ./dist/cli.js");
    }

    const help = run(process.execPath, [join(installed, "dist", "cli.js"), "--help"], consumer);
    if (!help.includes("Usage: reprokit")) {
      fail("packed CLI did not print its usage text");
    }

    const library = (await import(
      pathToFileURL(join(installed, "dist", "index.js")).href
    )) as { sanitize?: (value: unknown, options: { secret: string }) => { data: Record<string, unknown> } };
    if (typeof library.sanitize !== "function") {
      fail("packed entry point does not export sanitize()");
    }
    const result = library.sanitize({ email: "person@example.com" }, { secret: "verify" });
    if (result.data["email"] === "person@example.com") {
      fail("packed sanitize() did not pseudonymize the sample value");
    }

    console.log(`Verified ${archive} (${expectedFiles.length} files, CLI, library)`);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

await main();
