import { readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { sanitize } from "../src/index.js";

/**
 * Fixed, non-secret value used only to render the committed example output.
 *
 * Deterministic sanitization needs a secret so pseudonyms are stable; without
 * one the example could not be reproduced or diffed. This value is public on
 * purpose and must never be used for real captures. The CLI and runtime
 * require a caller-supplied secret and never fall back to this constant.
 */
export const EXAMPLE_SANITIZATION_SECRET = "reprokit-example-only-not-a-real-secret";

export const examplesDirectory = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "examples"
);

export const exampleSourcePath = join(examplesDirectory, "sample-response.json");
export const exampleOutputPath = join(
  examplesDirectory,
  "sample-response.sanitized.json"
);

/** Render the committed example output for a given input value. */
export function renderSanitizedExample(source: unknown): string {
  const result = sanitize(source, { secret: EXAMPLE_SANITIZATION_SECRET });
  return `${JSON.stringify(result.data, null, 2)}\n`;
}

/** Read the example input and return the output that should be committed. */
export async function buildExamples(): Promise<{
  sourcePath: string;
  outputPath: string;
  contents: string;
}> {
  const raw = await readFile(exampleSourcePath, "utf8");
  const source: unknown = JSON.parse(raw);
  return {
    sourcePath: exampleSourcePath,
    outputPath: exampleOutputPath,
    contents: renderSanitizedExample(source)
  };
}

async function main(): Promise<void> {
  const { sourcePath, outputPath, contents } = await buildExamples();
  await writeFile(outputPath, contents, "utf8");
  console.log(`Rendered ${sourcePath} -> ${outputPath}`);
}

const invokedPath = process.argv[1];
if (invokedPath !== undefined && import.meta.url === pathToFileURL(invokedPath).href) {
  await main();
}
