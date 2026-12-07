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
});
