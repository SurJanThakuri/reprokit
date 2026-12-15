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

  it("reports added and removed object keys", () => {
    const added = compareExchanges(
      makeExchange({ responseBody: { kind: "json", value: { a: 1 } } }),
      makeExchange({ responseBody: { kind: "json", value: { a: 1, b: 2 } } })
    );
    expect(added.differences).toEqual([
      { path: "response.body.value.b", kind: "added", actual: 2 }
    ]);

    const removed = compareExchanges(
      makeExchange({ responseBody: { kind: "json", value: { a: 1, b: 2 } } }),
      makeExchange({ responseBody: { kind: "json", value: { a: 1 } } })
    );
    expect(removed.differences).toEqual([
      { path: "response.body.value.b", kind: "removed", expected: 2 }
    ]);
  });

  it("reports added and removed array elements", () => {
    const added = compareExchanges(
      makeExchange({ responseBody: { kind: "json", value: [1] } }),
      makeExchange({ responseBody: { kind: "json", value: [1, 2] } })
    );
    expect(added.differences).toEqual([
      { path: "response.body.value[1]", kind: "added", actual: 2 }
    ]);

    const removed = compareExchanges(
      makeExchange({ responseBody: { kind: "json", value: [1, 2] } }),
      makeExchange({ responseBody: { kind: "json", value: [1] } })
    );
    expect(removed.differences).toEqual([
      { path: "response.body.value[1]", kind: "removed", expected: 2 }
    ]);
  });

  it("reports type changes between containers and scalars", () => {
    const arrayVsScalar = compareExchanges(
      makeExchange({ responseBody: { kind: "json", value: { a: 1 } } }),
      makeExchange({ responseBody: { kind: "json", value: [1] } })
    );
    expect(arrayVsScalar.differences).toEqual([
      {
        path: "response.body.value",
        kind: "type-changed",
        expected: { a: 1 },
        actual: [1]
      }
    ]);

    const objectVsScalar = compareExchanges(
      makeExchange({ responseBody: { kind: "json", value: { a: 1 } } }),
      makeExchange({ responseBody: { kind: "json", value: "text" } })
    );
    expect(objectVsScalar.differences).toEqual([
      {
        path: "response.body.value",
        kind: "type-changed",
        expected: { a: 1 },
        actual: "text"
      }
    ]);
  });

  it("quotes object keys that are not valid identifiers", () => {
    const result = compareExchanges(
      makeExchange({ responseBody: { kind: "json", value: { "x-trace": "a" } } }),
      makeExchange({ responseBody: { kind: "json", value: { "x-trace": "b" } } })
    );

    expect(result.differences).toEqual([
      { path: 'response.body.value["x-trace"]', kind: "changed", expected: "a", actual: "b" }
    ]);
  });

  it("ignores wildcard paths and configured header names", () => {
    const wildcard = compareExchanges(
      makeExchange({ responseBody: { kind: "json", value: { a: 1 } } }),
      makeExchange({ responseBody: { kind: "json", value: { a: 2 } } }),
      { ignorePaths: ["response.body.value.*"] }
    );
    expect(wildcard.same).toBe(true);

    const headers = compareExchanges(
      makeExchange({ requestHeaders: { "x-trace": "a" } }),
      makeExchange({ requestHeaders: { "x-trace": "b" } }),
      { ignoreHeaderNames: ["X-Trace"] }
    );
    expect(headers.same).toBe(true);
  });

  it("compares binary bodies by encoded bytes", () => {
    const result = compareExchanges(
      makeExchange({ responseBody: { kind: "binary", base64: "AA==" } }),
      makeExchange({ responseBody: { kind: "binary", base64: "AQ==" } })
    );

    expect(result.differences).toEqual([
      { path: "response.body.base64", kind: "changed", expected: "AA==", actual: "AQ==" }
    ]);
  });

  it("ignores default volatile headers even when their names are quoted in paths", () => {
    const expected = makeExchange({
      responseHeaders: { date: "Mon, 01 Jan 2026 00:00:00 GMT", "x-request-id": "a", "cf-ray": "1" }
    });
    const actual = makeExchange({
      responseHeaders: { date: "Tue, 02 Jan 2026 00:00:00 GMT", "x-request-id": "b", "cf-ray": "2" }
    });

    expect(compareExchanges(expected, actual).same).toBe(true);
  });

  it("reports multi-value headers element by element", () => {
    const result = compareExchanges(
      makeExchange({ requestHeaders: { "x-list": ["a", "b"] } }),
      makeExchange({ requestHeaders: { "x-list": ["a", "c"] } })
    );

    expect(result.differences).toEqual([
      { path: 'request.headers["x-list"][1]', kind: "changed", expected: "b", actual: "c" }
    ]);
  });
});
