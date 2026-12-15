import { describe, expect, it } from "vitest";
import { generatePlaywrightTest } from "../src/adapters/playwright.js";
import { generateMswHandlers } from "../src/adapters/msw.js";
import { makeExchange } from "./helpers.js";

describe("adapters", () => {
  it("generates a Playwright route test", () => {
    const source = generatePlaywrightTest([
      makeExchange({
        url: "https://api.example.test/users/1",
        status: 200,
        responseBody: { kind: "json", value: { id: 1 } }
      })
    ]);

    expect(source).toContain('import { test } from "@playwright/test"');
    expect(source).toContain('page.route("https://api.example.test/users/1"');
    expect(source).toContain('status: 200');
    expect(source).toContain('body: "{\\"id\\":1}"');
  });

  it("generates MSW handlers", () => {
    const source = generateMswHandlers([
      makeExchange({
        method: "POST",
        url: "https://api.example.test/users",
        status: 201,
        responseBody: { kind: "json", value: { ok: true } }
      })
    ]);

    expect(source).toContain('import { http, HttpResponse } from "msw"');
    expect(source).toContain('http.post("https://api.example.test/users"');
    expect(source).toContain("HttpResponse.json");
    expect(source).toContain('"ok": true');
  });

  it("renders text, binary, and omitted bodies for MSW", () => {
    const text = generateMswHandlers([
      makeExchange({ responseBody: { kind: "text", text: "plain", contentType: "text/plain" } })
    ]);
    expect(text).toContain('new HttpResponse("plain"');

    const binary = generateMswHandlers([
      makeExchange({ responseBody: { kind: "binary", base64: "AA==" } })
    ]);
    expect(binary).toContain('Uint8Array.from(Buffer.from("AA==", "base64"))');

    const omitted = generateMswHandlers([
      makeExchange({ responseBody: { kind: "omitted", reason: "size-limit" } })
    ]);
    expect(omitted).toContain("// Body was omitted in the fixture (size-limit).");
    expect(omitted).toContain("new HttpResponse(null");
  });

  it("renders exchanges without a response body for MSW", () => {
    const source = generateMswHandlers([makeExchange({ responseHeaders: {} })]);

    expect(source).toContain("return new HttpResponse(null, { status: 200 });");
  });

  it("honors a custom MSW export name and unknown methods", () => {
    const source = generateMswHandlers(
      [makeExchange({ method: "PURGE", url: "https://api.example.test/cache" })],
      { exportName: "cacheHandlers" }
    );

    expect(source).toContain("export const cacheHandlers = [");
    expect(source).toContain('http.all("https://api.example.test/cache"');
  });

  it("joins multi-value headers for MSW", () => {
    const source = generateMswHandlers([
      makeExchange({ responseHeaders: { "set-cookie": ["a=1", "b=2"] } })
    ]);

    expect(source).toContain('"set-cookie":"a=1, b=2"');
  });

  it("renders text, binary, and omitted bodies for Playwright", () => {
    const text = generatePlaywrightTest([
      makeExchange({ responseBody: { kind: "text", text: "plain" } })
    ]);
    expect(text).toContain('body: "plain",');

    const binary = generatePlaywrightTest([
      makeExchange({ responseBody: { kind: "binary", base64: "AA==" } })
    ]);
    expect(binary).toContain('body: Buffer.from("AA==", "base64"),');

    const omitted = generatePlaywrightTest([
      makeExchange({ responseBody: { kind: "omitted", reason: "unsupported-content-type" } })
    ]);
    expect(omitted).toContain("// Body was omitted in the fixture (unsupported-content-type).");
    expect(omitted).not.toContain("body:");
  });

  it("omits headers and body for a bare Playwright route", () => {
    const source = generatePlaywrightTest(
      [makeExchange({ responseHeaders: {} })],
      { testName: "replays one request" }
    );

    expect(source).toContain('test("replays one request"');
    expect(source).not.toContain("headers:");
    expect(source).not.toContain("body:");
    expect(source).toContain("status: 200,");
  });

  it("does not emit a standalone contentType field for JSON bodies", () => {
    const source = generatePlaywrightTest([
      makeExchange({
        responseHeaders: { "content-type": "application/json" },
        responseBody: { kind: "json", value: { ok: true } }
      })
    ]);

    expect(source).toContain('"content-type": "application/json"');
    expect(source).not.toContain("contentType:");
  });
});
