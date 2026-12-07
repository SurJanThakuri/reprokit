import { describe, expect, it } from "vitest";
import {
  sanitize,
  sanitizeExchange,
  sanitizeExchanges
} from "../src/sanitizer/sanitize.js";
import type { CapturedExchange } from "../src/types/exchange.js";
import { makeExchange } from "./helpers.js";

function jsonBodyValue(exchange: CapturedExchange): unknown {
  const body = exchange.response.body;
  if (body?.kind !== "json") {
    throw new Error("Expected a JSON response body");
  }
  return body.value;
}

describe("exchange sanitization", () => {
  it("redacts authorization headers and preserves safe headers", () => {
    const exchange = makeExchange({
      requestHeaders: {
        authorization: "Bearer super-secret",
        accept: "application/json"
      }
    });

    const result = sanitizeExchange(exchange, { secret: "header-secret" });

    expect(result.data.request.headers["authorization"]).toBe("[REDACTED]");
    expect(result.data.request.headers["accept"]).toBe("application/json");
    expect(result.report.transformedValues).toBe(1);
  });

  it("tokenizes Cookie and Set-Cookie values while preserving structure", () => {
    const exchange = makeExchange({
      requestHeaders: {
        cookie: "session=abc123; theme=dark"
      },
      responseHeaders: {
        "set-cookie": [
          "session=abc123; Path=/; HttpOnly; SameSite=Lax",
          "theme=dark; Path=/"
        ]
      }
    });

    const result = sanitizeExchange(exchange, { secret: "cookie-secret" });
    const cookie = result.data.request.headers["cookie"];
    const setCookies = result.data.response.headers["set-cookie"];

    expect(typeof cookie).toBe("string");
    if (typeof cookie !== "string") throw new Error("Expected a Cookie string");
    expect(cookie).not.toContain("abc123");
    expect(cookie).not.toContain("dark");
    expect(cookie).toContain("session=");
    expect(cookie).toContain("theme=");

    expect(Array.isArray(setCookies)).toBe(true);
    if (!Array.isArray(setCookies)) throw new Error("Expected Set-Cookie array");
    expect(setCookies).toHaveLength(2);
    const firstSetCookie = setCookies[0]!;
    expect(firstSetCookie).not.toContain("abc123");
    expect(firstSetCookie).toContain("Path=/");
    expect(firstSetCookie).toContain("HttpOnly");
    expect(firstSetCookie).toContain("SameSite=Lax");

    // The same original cookie value receives the same synthetic value in the
    // request and response, even though they are separate header fields.
    const requestToken = cookie.slice("session=".length).split(";")[0]?.trim();
    const responseToken = firstSetCookie
      .slice("session=".length)
      .split(";")[0]
      ?.trim();
    expect(requestToken).toBe(responseToken);
  });

  it("sanitizes unknown Set-Cookie segments instead of preserving them as attributes", () => {
    const exchange = makeExchange({
      responseHeaders: {
        "set-cookie": "first=one; second=two; Path=/"
      }
    });

    const result = sanitizeExchange(exchange, { secret: "combined-cookie-secret" });
    const value = result.data.response.headers["set-cookie"];

    expect(typeof value).toBe("string");
    if (typeof value !== "string") throw new Error("Expected Set-Cookie string");
    expect(value).not.toContain("one");
    expect(value).not.toContain("two");
    expect(value).toContain("Path=/");
    expect(value).toContain("first=");
    expect(value).toContain("second=");
  });

  it("honors explicit header rules and removes selected headers", () => {
    const exchange = makeExchange({
      requestHeaders: {
        authorization: "Bearer super-secret",
        "x-api-key": "key-value",
        accept: "application/json"
      }
    });

    const result = sanitizeExchange(exchange, {
      secret: "rule-secret",
      headers: {
        Authorization: "token",
        "x-api-key": "remove"
      }
    });

    expect(result.data.request.headers["authorization"]).toMatch(/^tok_[a-f0-9]{12}$/);
    expect(result.data.request.headers).not.toHaveProperty("x-api-key");
    expect(result.data.request.headers["accept"]).toBe("application/json");
  });

  it("sanitizes sensitive query parameters and preserves duplicates", () => {
    const exchange = makeExchange({
      url:
        "https://api.example.test/users" +
        "?access_token=super-secret" +
        "&email=person%40example.com" +
        "&keep=1&tag=a&tag=b"
    });

    const result = sanitizeExchange(exchange, { secret: "query-secret" });
    const url = new URL(result.data.request.url);

    expect(url.searchParams.get("access_token")).toBe("[REDACTED]");
    expect(url.searchParams.get("email")).toMatch(
      /^user-[a-f0-9]+@example\.test$/
    );
    expect(url.searchParams.get("keep")).toBe("1");
    expect(url.searchParams.getAll("tag")).toEqual(["a", "b"]);
    expect(result.data.request.url).not.toContain("super-secret");
    expect(result.data.request.url).not.toContain("person%40example.com");
  });

  it("removes explicitly configured query parameters", () => {
    const exchange = makeExchange({
      url: "https://api.example.test/users?session=abc123&keep=1"
    });

    const result = sanitizeExchange(exchange, {
      secret: "query-remove-secret",
      query: { session: "remove" }
    });
    const url = new URL(result.data.request.url);

    expect(url.searchParams.has("session")).toBe(false);
    expect(url.searchParams.get("keep")).toBe("1");
    expect(result.data.request.url).not.toContain("abc123");
  });

  it("leaves safe URLs byte-for-byte unchanged", () => {
    const original = "https://api.example.test/users?keep=1&tag=a";
    const exchange = makeExchange({ url: original });

    const result = sanitizeExchange(exchange, { secret: "safe-url-secret" });

    expect(result.data.request.url).toBe(original);
  });

  it("reports unclassified email-like query values without rewriting them", () => {
    const exchange = makeExchange({
      url: "https://api.example.test/users?contact=person%40example.com"
    });

    const result = sanitizeExchange(exchange, { secret: "review-secret" });
    const url = new URL(result.data.request.url);

    expect(url.searchParams.get("contact")).toBe("person@example.com");
    expect(
      result.report.reviewItems.some(
        (item) =>
          item.path === "request.url?contact" &&
          item.kind === "unclassified-email"
      )
    ).toBe(true);
    expect(result.report.warnings.join(" ")).toContain("manual review");
  });

  it("reports email-like text bodies without rewriting them", () => {
    const exchange = makeExchange({
      responseBody: {
        kind: "text",
        text: "Contact person@example.com for support.",
        contentType: "text/plain"
      }
    });

    const result = sanitizeExchange(exchange, { secret: "text-secret" });

    expect(result.data.response.body).toEqual(exchange.response.body);
    expect(
      result.report.reviewItems.some(
        (item) =>
          item.path === "response.body.text" &&
          item.kind === "unclassified-email"
      )
    ).toBe(true);
  });

  it("sanitizes JSON bodies and headers in one pass", () => {
    const exchange = makeExchange({
      requestHeaders: {
        authorization: "Bearer super-secret"
      },
      responseBody: {
        kind: "json",
        value: {
          email: "person@example.com",
          password: "hidden",
          total: 42
        }
      }
    });

    const result = sanitizeExchange(exchange, { secret: "combined-secret" });
    const value = jsonBodyValue(result.data) as Record<string, unknown>;

    expect(result.data.request.headers["authorization"]).toBe("[REDACTED]");
    expect(value["email"]).toMatch(/@example\.test$/);
    expect(value).not.toHaveProperty("password");
    expect(value["total"]).toBe(42);
  });

  it("shares one synthetic mapping across related exchanges", () => {
    const first = makeExchange({
      id: "rk_first",
      responseBody: {
        kind: "json",
        value: { email: "same@example.com" }
      }
    });
    const second = makeExchange({
      id: "rk_second",
      responseBody: {
        kind: "json",
        value: { email: "same@example.com" }
      }
    });

    const result = sanitizeExchanges([first, second], {
      secret: "shared-secret"
    });
    const firstValue = jsonBodyValue(result.data[0]!) as Record<string, unknown>;
    const secondValue = jsonBodyValue(result.data[1]!) as Record<string, unknown>;

    expect(firstValue["email"]).toBe(secondValue["email"]);
    expect(firstValue["email"]).toMatch(/@example\.test$/);
  });

  it("does not mutate the input exchange", () => {
    const exchange = makeExchange({
      requestHeaders: {
        cookie: "session=abc123"
      },
      responseBody: {
        kind: "json",
        value: { email: "person@example.com" }
      }
    });
    const snapshot = structuredClone(exchange);

    sanitizeExchange(exchange, { secret: "immutable-secret" });

    expect(exchange).toEqual(snapshot);
  });

  it("supports the generic token action", () => {
    const result = sanitize(
      { custom: "value-to-tokenize" },
      { secret: "token-secret", fields: { custom: "token" } }
    );

    expect(result.data.custom).toMatch(/^tok_[a-f0-9]{12}$/);
  });

  it("uses one mapping for duplicate values in non-deterministic mode", () => {
    const result = sanitize(
      [{ email: "same@example.com" }, { email: "same@example.com" }],
      { deterministic: false }
    );

    expect(result.data[0]?.email).toBe(result.data[1]?.email);
    expect(result.data[0]?.email).toMatch(/@example\.test$/);
  });
});
