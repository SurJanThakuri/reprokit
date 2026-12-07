import { z } from "zod";
import {
  FIXTURE_FILE_FORMAT,
  FIXTURE_FILE_VERSION
} from "../types/fixtures.js";

export const fixtureMetadataSchema = z
  .object({
    generator: z.string().min(1).max(128).optional(),
    exportedAt: z.iso.datetime({ offset: true }).optional()
  })
  .strict();

/**
 * Envelope validation deliberately leaves exchanges as unknown so callers can
 * validate each one and report indexed, path-aware errors.
 */
export const fixtureFileEnvelopeSchema = z
  .object({
    format: z.literal(FIXTURE_FILE_FORMAT),
    version: z.number().int().positive(),
    metadata: fixtureMetadataSchema.optional(),
    exchanges: z.array(z.unknown())
  })
  .strict();

export { FIXTURE_FILE_FORMAT, FIXTURE_FILE_VERSION };
