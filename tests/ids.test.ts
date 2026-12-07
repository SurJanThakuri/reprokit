import { describe, expect, it } from "vitest";
import { ReproKitError } from "../src/errors/index.js";
import {
  computeFixtureFingerprint,
  createFixtureId,
  FIXTURE_ID_PREFIX,
  stableStringify
} from "../src/ids/index.js";

const identity = {
  method: "GET",
  url: "https://api.example.test/users/1",
  timestamp: "2026-01-02T03:04:05.000Z",
  requestBody: { b: 2, a: 1 }
};

describe("stable fixture ids", () => {
  it("creates deterministic, path-safe ids", () => {
    const first = createFixtureId(identity);
    const second = createFixtureId({ ...identity });

    expect(first).toBe(second);
    expect(first.startsWith(FIXTURE_ID_PREFIX)).toBe(true);
    expect(first).toMatch(/^rk_[a-f0-9]{24}$/);
    expect(first).not.toContain("/");
  });

  it("ignores object key order in the request body", () => {
    expect(
      createFixtureId({
        ...identity,
        requestBody: { a: 1, b: 2 }
      })
    ).toBe(createFixtureId(identity));
  });

  it("normalizes method casing", () => {
    expect(createFixtureId({ ...identity, method: "get" })).toBe(
      createFixtureId(identity)
    );
  });

  it("changes when request-defining data changes", () => {
    const base = createFixtureId(identity);
    expect(
      createFixtureId({ ...identity, method: "POST" })
    ).not.toBe(base);
    expect(
      createFixtureId({ ...identity, url: "https://api.example.test/users/2" })
    ).not.toBe(base);
    expect(
      createFixtureId({ ...identity, timestamp: "2026-01-02T03:04:06.000Z" })
    ).not.toBe(base);
    expect(
      createFixtureId({ ...identity, requestBody: { a: 1, b: 3 } })
    ).not.toBe(base);
  });

  it("distinguishes an absent body from a null body", () => {
    const withoutBody = createFixtureId({
      method: "GET",
      url: identity.url,
      timestamp: identity.timestamp
    });
    const nullBody = createFixtureId({
      method: "GET",
      url: identity.url,
      timestamp: identity.timestamp,
      requestBody: null
    });

    expect(withoutBody).not.toBe(nullBody);
  });

  it("returns a full SHA-256 fingerprint", () => {
    expect(computeFixtureFingerprint(identity)).toMatch(/^[a-f0-9]{64}$/);
  });

  it("rejects empty identity fields", () => {
    expect(() => createFixtureId({ ...identity, method: "  " })).toThrow(
      ReproKitError
    );
    expect(() => createFixtureId({ ...identity, url: "" })).toThrow(
      ReproKitError
    );
    expect(() => createFixtureId({ ...identity, timestamp: "" })).toThrow(
      ReproKitError
    );
  });

  it("rejects circular and non-JSON request bodies", () => {
    const circular: Record<string, unknown> = {};
    circular["self"] = circular;

    expect(() =>
      createFixtureId({ ...identity, requestBody: circular })
    ).toThrowError(/circular/i);
    expect(() =>
      createFixtureId({ ...identity, requestBody: { value: Number.POSITIVE_INFINITY } })
    ).toThrowError(/non-JSON/);
    expect(() =>
      createFixtureId({ ...identity, requestBody: { value: undefined } })
    ).toThrowError(/non-JSON/);
  });
});

describe("stableStringify", () => {
  it("sorts object keys recursively", () => {
    expect(stableStringify({ z: 1, a: { d: 2, c: 3 } })).toBe(
      '{"a":{"c":3,"d":2},"z":1}'
    );
  });

  it("normalizes negative zero", () => {
    expect(stableStringify({ value: -0 })).toBe('{"value":0}');
  });

  it("rejects values JSON would silently drop or alter", () => {
    expect(() => stableStringify({ value: undefined })).toThrowError(/non-JSON/);
    expect(() => stableStringify({ value: () => 1 })).toThrowError(/non-JSON/);
    expect(() => stableStringify({ value: 1n })).toThrowError(/non-JSON/);
    expect(() => stableStringify(new Date())).toThrowError(/non-JSON/);
    expect(() => stableStringify([undefined])).toThrowError(/non-JSON/);
  });

  it("rejects deeply nested values instead of overflowing the stack", () => {
    let value: unknown = "leaf";
    for (let index = 0; index < 110; index += 1) {
      value = { next: value };
    }
    expect(() => stableStringify(value)).toThrowError(/deeper than/i);
  });
});
