import { describe, expect, it } from "vitest";
import {
  DuplicateFixtureError,
  ValidationError
} from "../src/errors/index.js";
import { FixtureCollection } from "../src/fixtures/collection.js";
import type { CapturedExchange } from "../src/types/index.js";
import { makeExchange } from "./helpers.js";

describe("FixtureCollection", () => {
  it("stores fixtures in insertion order", () => {
    const first = makeExchange({ id: "rk_first" });
    const second = makeExchange({
      id: "rk_second",
      url: "https://api.example.test/other"
    });
    const collection = new FixtureCollection([first, second]);

    expect(collection.size).toBe(2);
    expect([...collection].map((exchange) => exchange.id)).toEqual([
      "rk_first",
      "rk_second"
    ]);
    expect(collection.get("rk_first")).toEqual(first);
    expect(collection.toArray()).toHaveLength(2);
  });

  it("does not expose its internal array", () => {
    const collection = new FixtureCollection([makeExchange()]);
    const copy = collection.toArray();
    copy.pop();
    expect(collection.size).toBe(1);
  });

  it("rejects duplicate ids in the collection", () => {
    const collection = new FixtureCollection([makeExchange()]);
    expect(() => collection.add(makeExchange())).toThrow(DuplicateFixtureError);
    expect(collection.size).toBe(1);
  });

  it("rejects duplicates within one batch atomically", () => {
    const collection = new FixtureCollection();
    expect(() =>
      collection.addMany([makeExchange(), makeExchange()])
    ).toThrow(DuplicateFixtureError);
    expect(collection.size).toBe(0);
  });

  it("rejects an invalid batch atomically", () => {
    const collection = new FixtureCollection();
    const invalid = {
      ...makeExchange({ id: "rk_invalid", url: "https://api.example.test/bad" }),
      response: { status: 999 }
    } as unknown as CapturedExchange;

    expect(() =>
      collection.addMany([makeExchange({ id: "rk_valid" }), invalid])
    ).toThrow(ValidationError);
    expect(collection.has("rk_valid")).toBe(false);
    expect(collection.size).toBe(0);
  });

  it("validates and normalizes on insertion", () => {
    const collection = new FixtureCollection();
    collection.add(
      makeExchange({
        method: "delete",
        requestHeaders: { Accept: "application/json" }
      })
    );

    const exchange = collection.get("rk_test_fixture");
    expect(exchange?.request.method).toBe("DELETE");
    expect(exchange?.request.headers).toEqual({
      accept: "application/json"
    });
  });

  it("filters by method, status, source, and URL", () => {
    const collection = new FixtureCollection([
      makeExchange({ id: "rk_get", method: "GET", status: 200 }),
      makeExchange({
        id: "rk_post",
        method: "POST",
        status: 201,
        source: "har",
        url: "https://api.example.test/orders"
      }),
      makeExchange({
        id: "rk_delete",
        method: "DELETE",
        status: 404,
        source: "proxy",
        url: "https://api.example.test/orders/9"
      })
    ]);

    expect(collection.filter({ method: "get" }).map((item) => item.id)).toEqual([
      "rk_get"
    ]);
    expect(
      collection.filter({ method: ["GET", "DELETE"] }).map((item) => item.id)
    ).toEqual(["rk_get", "rk_delete"]);
    expect(collection.filter({ status: 201 }).map((item) => item.id)).toEqual([
      "rk_post"
    ]);
    expect(collection.filter({ source: "proxy" }).map((item) => item.id)).toEqual([
      "rk_delete"
    ]);
    expect(
      collection
        .filter({ url: "https://api.example.test/orders" })
        .map((item) => item.id)
    ).toEqual(["rk_post"]);
    expect(
      collection.filter({ url: /\/orders\/\d+$/ }).map((item) => item.id)
    ).toEqual(["rk_delete"]);
    expect(
      collection
        .filter({ method: "POST", status: 201, source: "har" })
        .map((item) => item.id)
    ).toEqual(["rk_post"]);
  });

  it("is safe to reuse global regular expressions in filters", () => {
    const collection = new FixtureCollection([makeExchange()]);
    const pattern = /users/g;

    expect(collection.filter({ url: pattern })).toHaveLength(1);
    expect(collection.filter({ url: pattern })).toHaveLength(1);
  });

  it("deletes and clears fixtures", () => {
    const collection = new FixtureCollection([
      makeExchange({ id: "rk_one" }),
      makeExchange({ id: "rk_two", url: "https://api.example.test/two" })
    ]);

    expect(collection.delete("rk_one")).toBe(true);
    expect(collection.delete("rk_one")).toBe(false);
    expect(collection.size).toBe(1);

    collection.clear();
    expect(collection.size).toBe(0);
  });
});
