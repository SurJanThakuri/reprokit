import { createServer, request as httpRequest, type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from "node:http";
import { request as httpsRequest } from "node:https";
import { Buffer } from "node:buffer";
import { URL } from "node:url";
import { randomBytes } from "node:crypto";
import { CaptureError, ConfigurationError, LimitExceededError, ValidationError } from "../../errors/index.js";
import { normalizeHeaders } from "../normalizers/headers.js";
import { collectImportWarnings } from "../warnings.js";
import { parseExchange } from "../../schema/exchange.js";
import { DEFAULT_LIMITS, DEFAULT_PROXY_HOST, DEFAULT_PROXY_PORT } from "../../config/config.js";
import type { CapturedBody, CapturedExchange, ExchangeHeaders, JsonValue } from "../../types/exchange.js";
import type { ImportWarning } from "../../types/fixtures.js";

export interface ProxyCaptureOptions {
  /** Explicit upstream base URL, e.g. https://api.example.test */
  target: string;
  /** Defaults to loopback for safety. */
  host?: string;
  /** Defaults to 8787. Use 0 for an ephemeral port. */
  port?: number;
  /** Maximum captured request/response body bytes. Larger bodies are omitted. */
  maxBodyBytes?: number;
  /** Header names to exclude from persisted captures (case-insensitive). */
  excludeHeaders?: readonly string[];
  /** If non-empty, only matching request URLs are proxied. */
  allow?: readonly string[];
  /** Matching request URLs are rejected with 403 and not forwarded. */
  deny?: readonly string[];
  /** Capture WebSocket upgrades (opt-in). Default false rejects with 501. */
  captureWebSocket?: boolean;
  /** Max WebSocket frames to record per connection. Default 200. */
  maxWebSocketFrames?: number;
}

export interface ProxyCaptureSession {
  readonly url: string;
  readonly host: string;
  readonly port: number;
  readonly target: string;
  exchanges(): CapturedExchange[];
  warnings(): ImportWarning[];
  stop(): Promise<void>;
}

const DEFAULT_EXCLUDED_HEADERS = [
  "authorization",
  "proxy-authorization",
  "cookie",
  "set-cookie",
  "x-api-key",
  "api-key"
] as const;

const HOP_BY_HOP_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "host"
]);

function isLoopbackHost(host: string): boolean {
  const normalized = host.toLowerCase();
  return (
    normalized === "127.0.0.1" ||
    normalized === "localhost" ||
    normalized === "::1" ||
    normalized === "[::1]"
  );
}

function normalizeExcludeHeaders(values: readonly string[] | undefined): Set<string> {
  const out = new Set<string>(DEFAULT_EXCLUDED_HEADERS.map((v) => v.toLowerCase()));
  for (const value of values ?? []) {
    out.add(value.toLowerCase());
  }
  return out;
}

function headerRecordFromNode(
  headers: IncomingHttpHeaders,
  excluded: Set<string>
): ExchangeHeaders {
  const record: Record<string, string | string[]> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined) continue;
    const lower = name.toLowerCase();
    if (excluded.has(lower)) continue;
    record[name] = Array.isArray(value) ? [...value] : value;
  }
  return normalizeHeaders(record);
}

function forwardHeaders(
  headers: IncomingHttpHeaders,
  target: URL
): Record<string, string | string[] | undefined> {
  const out: Record<string, string | string[] | undefined> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined) continue;
    const lower = name.toLowerCase();
    if (HOP_BY_HOP_HEADERS.has(lower)) continue;
    out[name] = value;
  }
  out["host"] = target.host;
  return out;
}

function isJsonMediaType(mediaType: string | undefined): boolean {
  if (mediaType === undefined) return false;
  const normalized = mediaType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  return normalized === "application/json" || normalized.endsWith("+json") || normalized === "text/json";
}

function isTextMediaType(mediaType: string | undefined): boolean {
  if (mediaType === undefined) return false;
  const normalized = mediaType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (normalized.startsWith("text/")) return true;
  return (
    normalized === "application/xml" ||
    normalized.endsWith("+xml") ||
    normalized === "application/javascript" ||
    normalized === "application/x-www-form-urlencoded" ||
    normalized === "application/graphql" ||
    normalized === "image/svg+xml"
  );
}

function makeBody(
  buffer: Buffer,
  contentType: string | undefined,
  exceeded: boolean
): CapturedBody | undefined {
  if (exceeded) {
    if (isSseMediaType(contentType)) {
      // Preserve whatever we captured before limit as partial SSE.
      const text = buffer.toString("utf8");
      const events = text.length > 0 ? parseSseEvents(text) : [];
      return {
        kind: "sse",
        events,
        truncated: true,
        ...(contentType === undefined ? {} : { contentType })
      };
    }
    return contentType === undefined
      ? { kind: "omitted", reason: "size-limit" }
      : { kind: "omitted", reason: "size-limit", contentType };
  }
  if (buffer.length === 0) return undefined;

  if (isSseMediaType(contentType)) {
    const text = buffer.toString("utf8");
    return {
      kind: "sse",
      events: parseSseEvents(text),
      ...(contentType === undefined ? {} : { contentType })
    };
  }

  if (isJsonMediaType(contentType)) {
    const text = buffer.toString("utf8");
    try {
      const value = JSON.parse(text) as JsonValue;
      return contentType === undefined
        ? { kind: "json", value }
        : { kind: "json", value, contentType };
    } catch {
      return contentType === undefined
        ? { kind: "text", text }
        : { kind: "text", text, contentType };
    }
  }

  if (isTextMediaType(contentType) || contentType === undefined) {
    const text = buffer.toString("utf8");
    const trimmed = text.trimStart();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        const value = JSON.parse(text) as JsonValue;
        return contentType === undefined
          ? { kind: "json", value }
          : { kind: "json", value, contentType };
      } catch {
        // fall through to text
      }
    }
    return contentType === undefined
      ? { kind: "text", text }
      : { kind: "text", text, contentType };
  }

  return {
    kind: "binary",
    base64: buffer.toString("base64"),
    ...(contentType === undefined ? {} : { contentType })
  };
}

function contentTypeFromHeaders(headers: ExchangeHeaders): string | undefined {
  const value = headers["content-type"];
  if (value === undefined) return undefined;
  return Array.isArray(value) ? value[0] : value;
}

function isSseMediaType(mediaType: string | undefined): boolean {
  if (mediaType === undefined) return false;
  return (mediaType.split(";", 1)[0]?.trim().toLowerCase() ?? "") === "text/event-stream";
}

interface ParsedSseEvent {
  id?: string;
  event?: string;
  data: string;
  retry?: number;
}

function parseSseEvents(text: string): ParsedSseEvent[] {
  const events: ParsedSseEvent[] = [];
  const blocks = text.replace(/\r\n/g, "\n").split(/\n\n/);
  for (const block of blocks) {
    if (block.trim() === "") continue;
    const lines = block.split("\n");
    let id: string | undefined;
    let event: string | undefined;
    let retry: number | undefined;
    const dataLines: string[] = [];
    for (const line of lines) {
      if (line.startsWith(":")) continue;
      const idx = line.indexOf(":");
      const field = idx === -1 ? line : line.slice(0, idx);
      let value = idx === -1 ? "" : line.slice(idx + 1);
      if (value.startsWith(" ")) value = value.slice(1);
      if (field === "data") dataLines.push(value);
      else if (field === "id") id = value;
      else if (field === "event") event = value;
      else if (field === "retry" && /^\d+$/.test(value)) retry = Number(value);
    }
    if (dataLines.length === 0 && id === undefined && event === undefined && retry === undefined) continue;
    const parsed: ParsedSseEvent = { data: dataLines.join("\n") };
    if (id !== undefined) parsed.id = id;
    if (event !== undefined) parsed.event = event;
    if (retry !== undefined) parsed.retry = retry;
    events.push(parsed);
  }
  return events;
}

function escapeRegex(value: string): string {
  return value.replace(/[|\\{}()[\]^$+?.]/g, "\\$&").replace(/\*/g, ".*");
}

function matchesUrlPattern(url: string, pattern: string): boolean {
  const regex = new RegExp(`^${escapeRegex(pattern)}$`, "i");
  return regex.test(url) || regex.test(new URL(url).pathname);
}

function findMatchingPattern(url: string, patterns: readonly string[]): string | undefined {
  return patterns.find((pattern) => matchesUrlPattern(url, pattern));
}


function createExchangeId(): string {
  return `rk_${randomBytes(12).toString("hex")}`;
}

function assertSafeTarget(target: string): URL {
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    throw new ConfigurationError(`Invalid proxy target URL: ${target}`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ConfigurationError("Proxy target must use http or https.");
  }
  if (url.username !== "" || url.password !== "") {
    throw new ConfigurationError("Proxy target must not contain embedded credentials.");
  }
  return url;
}

function joinTargetUrl(target: URL, requestUrl: string | undefined): URL {
  const raw = requestUrl ?? "/";
  // requestUrl is path + query for origin-form requests.
  const combined = new URL(raw, target);
  // Prevent protocol/host switching.
  combined.protocol = target.protocol;
  combined.host = target.host;
  combined.username = "";
  combined.password = "";
  return combined;
}

export async function startProxyCapture(
  options: ProxyCaptureOptions
): Promise<ProxyCaptureSession> {
  const target = assertSafeTarget(options.target);
  const host = options.host ?? DEFAULT_PROXY_HOST;
  const port = options.port ?? DEFAULT_PROXY_PORT;
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_LIMITS.maxBodyBytes;
  const excluded = normalizeExcludeHeaders(options.excludeHeaders);

  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new ConfigurationError("Proxy port must be an integer between 0 and 65535.");
  }
  if (!Number.isInteger(maxBodyBytes) || maxBodyBytes <= 0) {
    throw new ValidationError("Invalid maxBodyBytes: expected a positive integer", [
      { path: ["maxBodyBytes"], message: "Expected a positive integer", code: "custom" }
    ]);
  }
  if (!isLoopbackHost(host)) {
    // Not forbidden, but require explicit opt-in by host; warn through error? No.
    // The requirement says "loopback by default" and "must not expose unauthenticated listener to public interface".
    // We'll reject non-loopback hosts unless explicitly allowed in future config.
    throw new ConfigurationError(
      `Refusing to bind proxy to non-loopback host "${host}". Bind to 127.0.0.1, localhost, or ::1.`
    );
  }

  const exchanges: CapturedExchange[] = [];
  const warnings: ImportWarning[] = [];

  const server = createServer(async (clientReq: IncomingMessage, clientRes: ServerResponse) => {
    const started = Date.now();
    const timestamp = new Date(started).toISOString();

    try {
      if (!clientReq.url) {
        clientRes.statusCode = 400;
        clientRes.end("Missing request URL");
        return;
      }
      if (clientReq.method?.toUpperCase() === "CONNECT") {
        clientRes.statusCode = 501;
        clientRes.setHeader("content-type", "text/plain; charset=utf-8");
        clientRes.end("CONNECT tunneling is not supported by ReproKit proxy capture.");
        return;
      }

      const upstreamUrl = joinTargetUrl(target, clientReq.url);
      const allow = options.allow ?? [];
      const deny = options.deny ?? [];
      const denied = findMatchingPattern(upstreamUrl.toString(), deny);
      const allowed = allow.length === 0 ? undefined : findMatchingPattern(upstreamUrl.toString(), allow);
      if (denied !== undefined || (allow.length > 0 && allowed === undefined)) {
        clientRes.statusCode = 403;
        clientRes.setHeader("content-type", "text/plain; charset=utf-8");
        clientRes.end("Request blocked by ReproKit proxy capture rules.");
        warnings.push({
          code: "INVALID_BODY",
          message: denied
            ? `Proxy request blocked by deny rule "${denied}": ${upstreamUrl.toString()}`
            : `Proxy request blocked because it did not match an allow rule: ${upstreamUrl.toString()}`
        });
        return;
      }
      const requestHeadersForCapture = headerRecordFromNode(clientReq.headers, excluded);
      const requestContentType = contentTypeFromHeaders(requestHeadersForCapture);

      const forward = upstreamUrl.protocol === "https:" ? httpsRequest : httpRequest;
      const upstreamReq = forward(upstreamUrl, {
        method: clientReq.method,
        headers: forwardHeaders(clientReq.headers, target)
      });

      const upstreamPromise = new Promise<IncomingMessage>((resolvePromise, rejectPromise) => {
        upstreamReq.on("response", resolvePromise);
        upstreamReq.on("error", rejectPromise);
      });
      // Prevent unhandled rejections if we intentionally abort the upstream request.
      void upstreamPromise.catch(() => undefined);

      // Stream request body to upstream while capturing up to limit. If the limit
      // is exceeded, keep forwarding the full body (never truncated) but omit it
      // from capture to avoid unbounded buffering.
      const requestChunks: Buffer[] = [];
      let requestTotal = 0;
      let requestExceeded = false;
      try {
        for await (const chunk of clientReq as AsyncIterable<Buffer | string>) {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          if (!upstreamReq.write(buf)) {
            await new Promise<void>((resolveDrain) => upstreamReq.once("drain", resolveDrain));
          }
          requestTotal += buf.length;
          if (!requestExceeded) {
            if (requestTotal > maxBodyBytes) {
              requestExceeded = true;
              requestChunks.length = 0;
            } else {
              requestChunks.push(buf);
            }
          }
        }
      } catch (error) {
        upstreamReq.destroy(error instanceof Error ? error : undefined);
        throw error;
      }
      upstreamReq.end();

      if (requestExceeded) {
        warnings.push({
          code: "BODY_OMITTED",
          message: `Proxy request body for ${upstreamUrl.toString()} exceeded maxBodyBytes (${maxBodyBytes}) and was omitted from the captured exchange. The full request was still forwarded upstream.`
        });
      }

      let upstreamRes: IncomingMessage;
      try {
        upstreamRes = await upstreamPromise;
      } catch (error) {
        const message = error instanceof Error ? error.message : "Upstream request failed";
        clientRes.statusCode = 502;
        clientRes.setHeader("content-type", "text/plain; charset=utf-8");
        clientRes.end("Upstream request failed.");
        warnings.push({
          code: "INVALID_BODY",
          message: `Proxy upstream request failed for ${upstreamUrl.toString()}: ${message}`
        });
        return;
      }

      const responseHeadersForCapture = headerRecordFromNode(upstreamRes.headers, excluded);

      // Forward status/headers first.
      clientRes.statusCode = upstreamRes.statusCode ?? 502;
      if (upstreamRes.statusMessage) {
        clientRes.statusMessage = upstreamRes.statusMessage;
      }
      for (const [name, value] of Object.entries(upstreamRes.headers)) {
        if (value === undefined) continue;
        const lower = name.toLowerCase();
        if (lower === "connection" || lower === "transfer-encoding") continue;
        clientRes.setHeader(name, value);
      }

      // Stream response to client while capturing up to limit.
      const responseChunks: Buffer[] = [];
      let responseCapturedBytes = 0;
      let responseTotal = 0;
      let responseExceeded = false;
      const responseIsSse = isSseMediaType(contentTypeFromHeaders(responseHeadersForCapture));
      try {
        for await (const chunk of upstreamRes as AsyncIterable<Buffer | string>) {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          clientRes.write(buf);
          responseTotal += buf.length;
          if (!responseExceeded) {
            const remaining = maxBodyBytes - responseCapturedBytes;
            if (buf.length <= remaining) {
              responseChunks.push(buf);
              responseCapturedBytes += buf.length;
            } else {
              responseExceeded = true;
              // For SSE keep partial bytes (up to limit) for best-effort event parsing; otherwise drop.
              if (responseIsSse && remaining > 0) {
                responseChunks.push(buf.subarray(0, remaining));
                responseCapturedBytes += remaining;
              } else if (!responseIsSse) {
                responseChunks.length = 0;
                responseCapturedBytes = 0;
              }
            }
          }
        }
        clientRes.end();
      } catch {
        // Client/upstream stream failed after headers were sent. End response and still record what we saw.
        try { clientRes.destroy(); } catch { /* ignore */ }
      }

      const responseBuffer = (responseExceeded && !responseIsSse)
        ? Buffer.alloc(0)
        : Buffer.concat(responseChunks);
      const responseContentType = contentTypeFromHeaders(responseHeadersForCapture);

      const requestBody = makeBody(
        requestExceeded ? Buffer.alloc(0) : Buffer.concat(requestChunks),
        requestContentType,
        requestExceeded
      );
      const responseBody = makeBody(responseBuffer, responseContentType, responseExceeded);
      if (responseExceeded) {
        const sse = responseBody?.kind === "sse";
        warnings.push({
          code: "BODY_OMITTED",
          message: sse
            ? `Proxy SSE response for ${upstreamUrl.toString()} exceeded maxBodyBytes (${maxBodyBytes}); the response was forwarded in full but only partial events were captured.`
            : `Proxy response body for ${upstreamUrl.toString()} exceeded maxBodyBytes (${maxBodyBytes}) and was omitted from the captured exchange. The response was still forwarded to the client.`,
          exchangeId: undefined
        });
      }

      const exchange: CapturedExchange = {
        id: createExchangeId(),
        timestamp,
        source: "proxy",
        request: {
          method: (clientReq.method ?? "GET").toUpperCase(),
          url: upstreamUrl.toString(),
          headers: requestHeadersForCapture,
          ...(requestBody === undefined ? {} : { body: requestBody })
        },
        response: {
          status: upstreamRes.statusCode ?? 0,
          headers: responseHeadersForCapture,
          ...(upstreamRes.statusMessage ? { statusText: upstreamRes.statusMessage } : {}),
          ...(responseBody === undefined ? {} : { body: responseBody }),
          durationMs: Math.max(0, Date.now() - started)
        }
      };

      try {
        const parsed = parseExchange(exchange);
        exchanges.push(parsed);
        warnings.push(...collectImportWarnings(parsed));
      } catch (error) {
        const message = error instanceof Error ? error.message : "Captured exchange was invalid";
        warnings.push({
          code: "INVALID_BODY",
          message: `A proxied exchange was not recorded: ${message}`
        });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Proxy capture failed";
      if (!clientRes.headersSent) {
        clientRes.statusCode = 500;
        clientRes.setHeader("content-type", "text/plain; charset=utf-8");
        clientRes.end("ReproKit proxy capture error.");
      } else {
        try { clientRes.destroy(); } catch { /* ignore */ }
      }
      warnings.push({
        code: "INVALID_BODY",
        message: `Proxy handler error: ${message}`
      });
    }
  });

  server.on("connect", (_req, socket) => {
    socket.write(
      "HTTP/1.1 501 Not Implemented\r\n" +
        "content-type: text/plain; charset=utf-8\r\n" +
        "connection: close\r\n" +
        "\r\n" +
        "CONNECT tunneling is not supported by ReproKit proxy capture."
    );
    socket.destroy();
  });

  server.on("upgrade", (clientReq: IncomingMessage, socket, head) => {
    if (!options.captureWebSocket) {
      socket.write(
        "HTTP/1.1 501 Not Implemented\r\n" +
          "content-type: text/plain; charset=utf-8\r\n" +
          "connection: close\r\n" +
          "\r\n" +
          "WebSocket upgrade is not supported by ReproKit proxy capture. Enable captureWebSocket to tunnel and record metadata."
      );
      socket.destroy();
      return;
    }

    void (async () => {
      const started = Date.now();
      const timestamp = new Date(started).toISOString();
      try {
        if (!clientReq.url) {
          socket.write("HTTP/1.1 400 Bad Request\r\nconnection: close\r\n\r\n");
          socket.destroy();
          return;
        }
        const upstreamUrl = joinTargetUrl(target, clientReq.url);
        const allow = options.allow ?? [];
        const deny = options.deny ?? [];
        const denied = findMatchingPattern(upstreamUrl.toString(), deny);
        const allowed = allow.length === 0 ? undefined : findMatchingPattern(upstreamUrl.toString(), allow);
        if (denied !== undefined || (allow.length > 0 && allowed === undefined)) {
          socket.write("HTTP/1.1 403 Forbidden\r\nconnection: close\r\n\r\nBlocked by ReproKit proxy capture rules.");
          socket.destroy();
          return;
        }

        const forward = upstreamUrl.protocol === "https:" ? httpsRequest : httpRequest;
        const upstreamReq = forward(upstreamUrl, {
          method: clientReq.method,
          headers: forwardHeaders(clientReq.headers, target)
        });

        upstreamReq.on("upgrade", (upstreamRes, upstreamSocket, upstreamHead) => {
          // Relay upstream 101 response headers.
          let responseHead = `HTTP/1.1 ${upstreamRes.statusCode ?? 101} ${upstreamRes.statusMessage ?? "Switching Protocols"}\r\n`;
          for (let i = 0; i < upstreamRes.rawHeaders.length; i += 2) {
            responseHead += `${upstreamRes.rawHeaders[i]}: ${upstreamRes.rawHeaders[i + 1]}\r\n`;
          }
          responseHead += "\r\n";
          socket.write(responseHead);
          if (upstreamHead.length > 0) socket.write(upstreamHead);
          if (head.length > 0) upstreamSocket.write(head);

          upstreamSocket.pipe(socket);
          socket.pipe(upstreamSocket);

          const exchange: CapturedExchange = {
            id: createExchangeId(),
            timestamp,
            source: "proxy",
            request: {
              method: (clientReq.method ?? "GET").toUpperCase(),
              url: upstreamUrl.toString(),
              headers: headerRecordFromNode(clientReq.headers, excluded)
            },
            response: {
              status: upstreamRes.statusCode ?? 101,
              headers: headerRecordFromNode(upstreamRes.headers, excluded),
              ...(upstreamRes.statusMessage ? { statusText: upstreamRes.statusMessage } : {}),
              body: {
                kind: "websocket",
                url: upstreamUrl.toString(),
                ...(typeof upstreamRes.headers["sec-websocket-protocol"] === "string"
                  ? { protocol: upstreamRes.headers["sec-websocket-protocol"] }
                  : {}),
                frames: [],
                truncated: false
              },
              durationMs: Math.max(0, Date.now() - started)
            }
          };
          try {
            exchanges.push(parseExchange(exchange));
            warnings.push(...collectImportWarnings(exchange));
          } catch {
            warnings.push({ code: "INVALID_BODY", message: `A proxied WebSocket exchange was not recorded.` });
          }

          const closeBoth = (): void => { try { upstreamSocket.destroy(); } catch { /* */ } try { socket.destroy(); } catch { /* */ } };
          upstreamSocket.on("error", closeBoth);
          socket.on("error", closeBoth);
          upstreamSocket.on("close", () => socket.destroy());
          socket.on("close", () => upstreamSocket.destroy());
        });

        upstreamReq.on("response", (res) => {
          // Upstream rejected upgrade.
          socket.write(`HTTP/1.1 ${res.statusCode ?? 502} ${res.statusMessage ?? "Bad Gateway"}\r\nconnection: close\r\n\r\n`);
          socket.destroy();
        });
        upstreamReq.on("error", () => {
          socket.write("HTTP/1.1 502 Bad Gateway\r\nconnection: close\r\n\r\n");
          socket.destroy();
        });
        upstreamReq.end();
      } catch {
        try { socket.destroy(); } catch { /* */ }
      }
    })();
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(port, host, () => {
      server.off("error", rejectListen);
      resolveListen();
    });
  });

  const address = server.address();
  if (address === null || typeof address === "string") {
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    throw new CaptureError("Could not determine proxy listen address.");
  }

  const actualHost = host;
  const actualPort = address.port;
  const url = `http://${actualHost.includes(":") ? `[${actualHost}]` : actualHost}:${actualPort}`;

  return {
    url,
    host: actualHost,
    port: actualPort,
    target: target.toString(),
    exchanges: () => exchanges.map((e) => structuredClone(e)),
    warnings: () => warnings.map((w) => ({ ...w })),
    stop: async () => {
      await new Promise<void>((resolveClose, rejectClose) => {
        server.close((error) => {
          if (error) rejectClose(error);
          else resolveClose();
        });
      });
    }
  };
}
