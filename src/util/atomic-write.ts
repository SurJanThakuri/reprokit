import { randomBytes } from "node:crypto";
import { mkdir, rename, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

/**
 * Write a file without ever leaving a partially written target. The temporary
 * file is created in the destination directory so rename stays on one volume.
 */
export async function writeFileAtomic(
  filePath: string,
  contents: string
): Promise<void> {
  const directory = dirname(filePath);
  await mkdir(directory, { recursive: true });

  const temporaryPath = join(
    directory,
    `.${basename(filePath)}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`
  );

  try {
    await writeFile(temporaryPath, contents, {
      encoding: "utf8",
      flag: "wx"
    });
    await rename(temporaryPath, filePath);
  } catch (error) {
    try {
      await unlink(temporaryPath);
    } catch {
      // The temporary file may not exist if creation failed.
    }
    throw error;
  }
}
