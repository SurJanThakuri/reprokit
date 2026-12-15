import { mkdir, mkdtemp, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { writeFileAtomic } from "../src/util/atomic-write.js";

async function tempDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), "reprokit-atomic-"));
}

describe("writeFileAtomic", () => {
  it("creates missing parent directories and writes the file", async () => {
    const directory = await tempDir();
    const target = join(directory, "nested", "deeper", "out.json");

    await writeFileAtomic(target, "first");

    expect(await readFile(target, "utf8")).toBe("first");
  });

  it("replaces an existing file without leaving temporary files behind", async () => {
    const directory = await tempDir();
    const target = join(directory, "out.json");
    await writeFile(target, "old", "utf8");

    await writeFileAtomic(target, "new");

    expect(await readFile(target, "utf8")).toBe("new");
    expect((await readdir(directory)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  it("removes the temporary file and rethrows when the rename fails", async () => {
    const directory = await tempDir();
    const target = join(directory, "occupied");
    // A non-empty directory cannot be replaced by rename, so the atomic write fails.
    await mkdir(target);
    await writeFile(join(target, "keep.txt"), "keep", "utf8");

    await expect(writeFileAtomic(target, "replacement")).rejects.toThrow();

    const stats = await stat(target);
    expect(stats.isDirectory()).toBe(true);
    expect(await readFile(join(target, "keep.txt"), "utf8")).toBe("keep");
    expect((await readdir(directory)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });
});
