import { createHash } from "node:crypto";
import { ReproKitError } from "../errors/index.js";
import type { FixtureIdentityInput } from "../types/exchange.js";

export const FIXTURE_ID_PREFIX = "rk_";
const MAX_CANONICAL_DEPTH = 100;

function invalidValue(path: string): ReproKitError {
  return new ReproKitError(
    `Cannot create a stable fixture identity from a non-JSON value at ${path}.`,
    {
      code: "INVALID_JSON_VALUE",
      details: {
        path,
        hint: "Only null, strings, finite numbers, booleans, arrays, and plain objects are supported."
      }
    }
  );
}

function canonicalize(value: unknown, path: string, depth: number, seen: WeakSet<object>): unknown {
  if (depth > MAX_CANONICAL_DEPTH) {
    throw new ReproKitError(
      `Cannot serialize a value nested deeper than ${MAX_CANONICAL_DEPTH} levels at ${path}.`,
      { code: "JSON_DEPTH_EXCEEDED", details: { path, maxDepth: MAX_CANONICAL_DEPTH } }
    );
  }

  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return value;
  }

  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw invalidValue(path);
    }
    return Object.is(value, -0) ? 0 : value;
  }

  if (Array.isArray(value)) {
    if (seen.has(value)) {
      throw new ReproKitError(`Cannot serialize a circular value at ${path}.`, {
        code: "CIRCULAR_VALUE",
        details: { path }
      });
    }
    seen.add(value);
    const output = value.map((item, index) =>
      canonicalize(item, `${path}[${index}]`, depth + 1, seen)
    );
    seen.delete(value);
    return output;
  }

  if (typeof value !== "object") {
    throw invalidValue(path);
  }

  if (seen.has(value)) {
    throw new ReproKitError(`Cannot serialize a circular value at ${path}.`, {
      code: "CIRCULAR_VALUE",
      details: { path }
    });
  }

  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw invalidValue(path);
  }

  if (Object.getOwnPropertySymbols(value).length > 0) {
    throw invalidValue(path);
  }

  seen.add(value);
  const record = value as Record<string, unknown>;
  const output: Record<string, unknown> = Object.create(null);
  for (const key of Object.keys(record).sort()) {
    output[key] = canonicalize(record[key], `${path}.${key}`, depth + 1, seen);
  }
  seen.delete(value);
  return output;
}

/**
 * Deterministic JSON serialization with sorted object keys. Throws on values
 * that JSON would silently drop or alter, such as undefined, functions, and
 * bigint values.
 */
export function stableStringify(value: unknown): string {
  return JSON.stringify(canonicalize(value, "$", 0, new WeakSet<object>()));
}

/**
 * Full SHA-256 fingerprint of the fixture identity. The identity intentionally
 * covers only request-defining data: source, response timing, and response
 * content changes must not change the fixture ID.
 */
export function computeFixtureFingerprint(
  identity: FixtureIdentityInput
): string {
  const method = identity.method.trim().toUpperCase();
  if (method === "") {
    throw new ReproKitError("A fixture identity requires a non-empty HTTP method.", {
      code: "INVALID_FIXTURE_IDENTITY"
    });
  }
  if (identity.url === "") {
    throw new ReproKitError("A fixture identity requires a non-empty URL.", {
      code: "INVALID_FIXTURE_IDENTITY"
    });
  }
  if (identity.timestamp === "") {
    throw new ReproKitError(
      "A fixture identity requires a non-empty timestamp.",
      { code: "INVALID_FIXTURE_IDENTITY" }
    );
  }

  // Tag the presence of a body so an absent body and a literal JSON `null`
  // body remain distinct identities.
  const body =
    identity.requestBody === undefined
      ? ["no-body"]
      : ["body", canonicalize(identity.requestBody, "$.requestBody", 0, new WeakSet<object>())];

  const payload = JSON.stringify([
    "reprokit.fixture.v1",
    method,
    identity.url,
    identity.timestamp,
    body
  ]);

  return createHash("sha256").update(payload, "utf8").digest("hex");
}

/**
 * Create a stable, path-safe fixture ID. The same method, URL, timestamp, and
 * request body always produce the same ID.
 */
export function createFixtureId(identity: FixtureIdentityInput): string {
  return `${FIXTURE_ID_PREFIX}${computeFixtureFingerprint(identity).slice(0, 24)}`;
}
