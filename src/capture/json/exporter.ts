import { resolve } from "node:path";
import {
  DuplicateFixtureError,
  ExportError,
  ValidationError
} from "../../errors/index.js";
import { parseExchanges } from "../../schema/exchange.js";
import { fixtureMetadataSchema } from "../../schema/fixture-file.js";
import {
  summarizeIssues,
  zodIssuesToValidationIssues
} from "../../schema/format.js";
import {
  FIXTURE_FILE_FORMAT,
  FIXTURE_FILE_VERSION
} from "../../types/fixtures.js";
import type {
  CapturedExchange
} from "../../types/exchange.js";
import type {
  FixtureFile,
  FixtureFileMetadata
} from "../../types/fixtures.js";
import { writeFileAtomic } from "../../util/atomic-write.js";

export interface JsonExportOptions {
  /**
   * Optional metadata. Export timestamps are opt-in so repeated exports of the
   * same fixtures can remain byte-for-byte reproducible.
   */
  metadata?: FixtureFileMetadata;
}

function assertUniqueIds(exchanges: readonly CapturedExchange[]): void {
  const seen = new Set<string>();
  for (const exchange of exchanges) {
    if (seen.has(exchange.id)) {
      throw new DuplicateFixtureError(exchange.id, "in the export set");
    }
    seen.add(exchange.id);
  }
}

/**
 * Validate and build the fixture file envelope. Input exchanges are never
 * mutated.
 */
export function createFixtureFile(
  exchanges: readonly CapturedExchange[],
  options: JsonExportOptions = {}
): FixtureFile {
  const validated = parseExchanges([...exchanges], "exchanges");
  assertUniqueIds(validated);

  const file: FixtureFile = {
    format: FIXTURE_FILE_FORMAT,
    version: FIXTURE_FILE_VERSION,
    exchanges: validated
  };

  if (options.metadata !== undefined) {
    const metadata = fixtureMetadataSchema.safeParse(options.metadata);
    if (!metadata.success) {
      const issues = zodIssuesToValidationIssues(metadata.error).map(
        (issue) => ({
          ...issue,
          path: ["metadata", ...issue.path]
        })
      );
      throw new ValidationError(
        `Invalid fixture metadata: ${summarizeIssues(issues)}`,
        issues
      );
    }
    file.metadata = metadata.data;
  }

  return file;
}

/** Serialize a fixture file with stable human-readable formatting. */
export function serializeFixtureFile(
  exchanges: readonly CapturedExchange[],
  options: JsonExportOptions = {}
): string {
  return `${JSON.stringify(createFixtureFile(exchanges, options), null, 2)}\n`;
}

/**
 * Atomically write a fixture file. The destination is left untouched if
 * validation, serialization, or writing fails.
 */
export async function exportJsonFile(
  exchanges: readonly CapturedExchange[],
  filePath: string,
  options: JsonExportOptions = {}
): Promise<string> {
  const absolutePath = resolve(filePath);
  const contents = serializeFixtureFile(exchanges, options);

  try {
    await writeFileAtomic(absolutePath, contents);
  } catch (error) {
    throw new ExportError(`Could not write fixture file: ${absolutePath}`, {
      cause: error,
      details: { path: absolutePath }
    });
  }

  return absolutePath;
}
