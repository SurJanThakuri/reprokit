import { access, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
const manifestPath = join(root, "package.json");

interface Manifest {
  name: string;
  private?: boolean;
  bin?: Record<string, string> | string;
  main: string;
  types: string;
  exports: Record<string, { types: string; import: string }>;
  files: string[];
  engines: { node: string };
}

async function readManifest(): Promise<Manifest> {
  return JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
}

describe("package manifest", () => {
  it("identifies the published package", async () => {
    const manifest = await readManifest();

    expect(manifest.name).toBe("reprokit-fixtures");
    // Yarn 4 normalizes `private: false` away on install; absence means publishable.
    expect(manifest.private).not.toBe(true);
  });

  it("exposes the reprokit command from the built entry point", async () => {
    const manifest = await readManifest();

    expect(manifest.bin).toEqual({ reprokit: "./dist/cli.js" });
    expect(manifest.main).toBe("./dist/index.js");
    expect(manifest.types).toBe("./dist/index.d.ts");
    expect(manifest.exports["."]).toEqual({
      types: "./dist/index.d.ts",
      import: "./dist/index.js"
    });
  });

  it("ships the documentation and examples the README links to", async () => {
    const manifest = await readManifest();

    for (const entry of ["dist", "docs", "examples", "README.md", "SECURITY.md", "LICENSE", "CHANGELOG.md"]) {
      expect(manifest.files).toContain(entry);
    }

    for (const entry of ["README.md", "SECURITY.md", "LICENSE", "CHANGELOG.md", "docs/release.md", "examples/README.md"]) {
      await expect(access(join(root, entry))).resolves.toBeUndefined();
    }
  });

  it("targets the Node version required by the dev toolchain", async () => {
    const manifest = await readManifest();

    expect(manifest.engines.node).toBe(">=22.18.0");
  });
});
