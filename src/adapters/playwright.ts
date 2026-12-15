import type { CapturedExchange } from "../types/exchange.js";

export interface PlaywrightGeneratorOptions {
  /** Test name in the generated snippet. */
  testName?: string;
}

function escapeString(value: string): string {
  return JSON.stringify(value);
}

function headersForPlaywright(headers: Record<string, string | string[]>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    out[name] = Array.isArray(value) ? value.join(", ") : value;
  }
  return out;
}

function bodyForExchange(exchange: CapturedExchange): string | undefined {
  const body = exchange.response.body;
  if (body === undefined) return undefined;
  switch (body.kind) {
    case "json":
      return JSON.stringify(JSON.stringify(body.value));
    case "text":
      return JSON.stringify(body.text);
    case "binary":
      return `Buffer.from(${JSON.stringify(body.base64)}, "base64")`;
    case "sse":
      return JSON.stringify(body.events.map((e) => `data: ${e.data}`).join("\n\n"));
    case "websocket":
    case "omitted":
      return undefined;
  }
}

export function generatePlaywrightRoute(exchange: CapturedExchange): string {
  const url = exchange.request.url;
  const status = exchange.response.status;
  const headers = headersForPlaywright(exchange.response.headers);
  const body = bodyForExchange(exchange);

  const lines: string[] = [];
  lines.push(`  await page.route(${escapeString(url)}, async (route) => {`);
  lines.push(`    await route.fulfill({`);
  lines.push(`      status: ${status},`);
  if (Object.keys(headers).length > 0) {
    lines.push(`      headers: ${JSON.stringify(headers, null, 2).split("\n").map((l, i) => (i === 0 ? l : `      ${l}`)).join("\n")},`);
  }
  if (body !== undefined) {
    lines.push(`      body: ${body},`);
  } else if (exchange.response.body?.kind === "omitted") {
    lines.push(`      // Body was omitted in the fixture (${exchange.response.body.reason}).`);
  } else if (exchange.response.body?.kind === "websocket") {
    lines.push(`      // WebSocket handshake capture; Playwright route cannot replay WebSocket frames.`);
  }
  lines.push(`    });`);
  lines.push(`  });`);
  return lines.join("\n");
}

export function generatePlaywrightTest(
  exchanges: readonly CapturedExchange[],
  options: PlaywrightGeneratorOptions = {}
): string {
  const testName = options.testName ?? "replays captured fixtures";
  const lines: string[] = [];
  lines.push(`import { test } from "@playwright/test";`);
  lines.push("");
  lines.push(`test(${escapeString(testName)}, async ({ page }) => {`);
  for (const exchange of exchanges) {
    lines.push(generatePlaywrightRoute(exchange));
  }
  lines.push("});");
  lines.push("");
  return lines.join("\n");
}
