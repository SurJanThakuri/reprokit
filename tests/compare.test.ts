import { describe, expect, it } from "vitest";
import { compareExchanges } from "../src/compare/compare.js";
import { makeExchange } from "./helpers.js";

describe("compareExchanges", () => {
  it("ignores volatile fields by default", () => {
    const expected = makeExchange({ id: "rk_a", timestamp: "2026-01-01T00:00:00.000Z", durationMs: 10 });
    const actual = makeExchange({ id: "rk_b", timestamp: "2026-01-02T00:00:00.000Z", durationMs: 99 });

    const result = compareExchanges(expected, actual);
    expect(result.same).toBe(true);
    expect(result.differences).toEqual([]);
  });

  it("reports status and body differences", () => {
    const expected = makeExchange({ status: 200, responseBody: { kind: "json", value: { ok: true } } });
    const actual = makeExchange({ status: 500, responseBody: { kind: "json", value: { ok: false } } });

    const result = compareExchanges(expected, actual);
    expect(result.same).toBe(false);
    expect(result.differences).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "response.status", kind: "changed" }),
        expect.objectContaining({ path: "response.body.value.ok", kind: "changed" })
      ])
    );
  });

  it("supports custom ignore paths", () => {
    const expected = makeExchange({ status: 200 });
    const actual = makeExchange({ status: 201 });

    const result = compareExchanges(expected, actual, { ignorePaths: ["response.status"] });
    expect(result.same).toBe(true);
  });
});
