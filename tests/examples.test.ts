import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  buildExamples,
  exampleOutputPath,
  exampleSourcePath,
  renderSanitizedExample
} from "../scripts/build-examples.js";

describe("examples", () => {
  it("keeps the committed sanitized sample in sync with the sanitizer", async () => {
    const built = await buildExamples();
    const committed = await readFile(exampleOutputPath, "utf8");

    expect(committed).toBe(built.contents);
  });

  it("derives the committed sample from the checked-in input", async () => {
    const raw = await readFile(exampleSourcePath, "utf8");
    const source: unknown = JSON.parse(raw);

    expect(renderSanitizedExample(source)).toBe(
      await readFile(exampleOutputPath, "utf8")
    );
  });

  it("does not leak the sample input values into the sanitized sample", async () => {
    const raw = await readFile(exampleSourcePath, "utf8");
    const source: unknown = JSON.parse(raw);
    const output = renderSanitizedExample(source);

    expect(output).not.toContain("sample@example.com");
    expect(output).not.toContain("2025550100");
    expect(output).not.toContain("do-not-commit-real-secrets");
    expect(output).toContain("user-");
    expect(output.endsWith("\n")).toBe(true);
  });
});
