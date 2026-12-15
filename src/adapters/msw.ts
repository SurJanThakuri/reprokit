import type { CapturedExchange } from "../types/exchange.js";

export interface MswGeneratorOptions {
  /** Export name for the handlers array. Defaults to "handlers". */
  exportName?: string;
}

function headersForMsw(headers: Record<string, string | string[]>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    out[name] = Array.isArray(value) ? value.join(", ") : value;
  }
  return out;
}

function methodToMsw(method: string): string {
  const lower = method.toLowerCase();
  const known = new Set(["get", "post", "put", "patch", "delete", "options", "head", "all"]);
  return known.has(lower) ? lower : "all";
}

function responseExpr(exchange: CapturedExchange): string {
  const status = exchange.response.status;
  const headers = headersForMsw(exchange.response.headers);
  const hasHeaders = Object.keys(headers).length > 0;
  const initParts: string[] = [`status: ${status}`];
  if (hasHeaders) initParts.push(`headers: ${JSON.stringify(headers)}`);
  const init = `{ ${initParts.join(", ")} }`;

  const body = exchange.response.body;
  if (body === undefined) {
    return `return new HttpResponse(null, ${init});`;
  }

  switch (body.kind) {
    case "json":
      return `return HttpResponse.json(${JSON.stringify(body.value, null, 2)}, ${init});`;
    case "text":
      return `return new HttpResponse(${JSON.stringify(body.text)}, ${init});`;
    case "binary":
      return [
        `const body = Uint8Array.from(Buffer.from(${JSON.stringify(body.base64)}, "base64"));`,
        `return new HttpResponse(body, ${init});`
      ].join("\n    ");
    case "sse":
      return [
        `// SSE body (${body.events.length} event(s)${body.truncated ? ", truncated" : ""}).`,
        `return new HttpResponse(${JSON.stringify(body.events.map((e) => e.data).join("\n"))}, ${init});`
      ].join("\n    ");
    case "websocket":
      return [
        `// WebSocket handshake capture (${body.frames.length} frame(s)); MSW cannot replay WebSocket frames.`,
        `return new HttpResponse(null, ${init});`
      ].join("\n    ");
    case "omitted":
      return [
        `// Body was omitted in the fixture (${body.reason}).`,
        `return new HttpResponse(null, ${init});`
      ].join("\n    ");
  }
}

export function generateMswHandler(exchange: CapturedExchange): string {
  const method = methodToMsw(exchange.request.method);
  const url = JSON.stringify(exchange.request.url);
  const body = responseExpr(exchange);
  return [
    `  http.${method}(${url}, () => {`,
    ...body.split("\n").map((line) => `    ${line}`),
    `  }),`
  ].join("\n");
}

export function generateMswHandlers(
  exchanges: readonly CapturedExchange[],
  options: MswGeneratorOptions = {}
): string {
  const exportName = options.exportName ?? "handlers";
  const lines: string[] = [];
  lines.push(`import { http, HttpResponse } from "msw";`);
  lines.push("");
  lines.push(`export const ${exportName} = [`);
  for (const exchange of exchanges) {
    lines.push(generateMswHandler(exchange));
  }
  lines.push("];");
  lines.push("");
  return lines.join("\n");
}
