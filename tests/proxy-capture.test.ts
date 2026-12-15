import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { connect } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { startProxyCapture } from "../src/capture/proxy/proxy.js";
import { ConfigurationError, ValidationError } from "../src/errors/index.js";

interface StartedServer {
  url: string;
  close(): Promise<void>;
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function startUpstream(
  handler: (req: IncomingMessage, res: ServerResponse) => Promise<void> | void
): Promise<StartedServer> {
  const server = createServer((req, res) => {
    void Promise.resolve(handler(req, res)).catch((error) => {
      res.statusCode = 500;
      res.end(error instanceof Error ? error.message : "upstream error");
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });

  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("Unexpected upstream address");
  }

  return {
    url: `http://127.0.0.1:${address.port}`,
    close: async () => {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
  };
}

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const cleanup = cleanups.pop();
    if (cleanup) await cleanup();
  }
});

describe("proxy capture", () => {
  it("rejects non-loopback bind hosts", async () => {
    await expect(
      startProxyCapture({ target: "https://api.example.test", host: "0.0.0.0", port: 0 })
    ).rejects.toThrow(/loopback/i);
  });

  it("rejects invalid targets and invalid limits", async () => {
    await expect(startProxyCapture({ target: "ftp://api.example.test" })).rejects.toBeInstanceOf(ConfigurationError);
    await expect(startProxyCapture({ target: "https://user:pass@api.example.test" })).rejects.toBeInstanceOf(ConfigurationError);
    await expect(startProxyCapture({ target: "https://api.example.test", port: 70000 })).rejects.toBeInstanceOf(ConfigurationError);
    await expect(startProxyCapture({ target: "https://api.example.test", maxBodyBytes: 0 })).rejects.toBeInstanceOf(ValidationError);
  });

  it("forwards requests and captures sanitized exchanges", async () => {
    const upstream = await startUpstream(async (req, res) => {
      const body = await readBody(req);
      res.statusCode = 201;
      res.setHeader("content-type", "application/json");
      res.setHeader("x-upstream", "yes");
      res.end(JSON.stringify({ ok: true, received: JSON.parse(body) }));
    });
    cleanups.push(upstream.close);

    const proxy = await startProxyCapture({ target: upstream.url, port: 0 });
    cleanups.push(proxy.stop);

    const response = await fetch(`${proxy.url}/users?limit=1`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer top-secret",
        "x-trace": "trace-1"
      },
      body: JSON.stringify({ name: "Ada" })
    });

    expect(response.status).toBe(201);
    expect(response.headers.get("x-upstream")).toBe("yes");
    const payload = (await response.json()) as { ok: boolean; received: { name: string } };
    expect(payload).toEqual({ ok: true, received: { name: "Ada" } });

    const exchanges = proxy.exchanges();
    expect(exchanges).toHaveLength(1);
    const exchange = exchanges[0]!;
    expect(exchange.source).toBe("proxy");
    expect(exchange.request.method).toBe("POST");
    expect(new URL(exchange.request.url).pathname).toBe("/users");
    expect(exchange.request.headers["x-trace"]).toBe("trace-1");
    expect(exchange.request.headers).not.toHaveProperty("authorization");
    expect(exchange.request.body).toEqual({
      kind: "json",
      value: { name: "Ada" },
      contentType: "application/json"
    });
    expect(exchange.response.status).toBe(201);
    expect(exchange.response.body).toMatchObject({
      kind: "json",
      value: { ok: true, received: { name: "Ada" } }
    });
  });

  it("returns 501 for WebSocket upgrade requests", async () => {
    const upstream = await startUpstream((_req, res) => {
      res.statusCode = 200;
      res.end("ok");
    });
    cleanups.push(upstream.close);

    const proxy = await startProxyCapture({ target: upstream.url, port: 0 });
    cleanups.push(proxy.stop);

    const raw = await new Promise<string>((resolve, reject) => {
      const socket = connect(proxy.port, "127.0.0.1");
      let data = "";
      socket.setEncoding("utf8");
      socket.on("data", (chunk) => {
        data += chunk;
        if (data.includes("\r\n\r\n")) {
          socket.destroy();
          resolve(data);
        }
      });
      socket.on("end", () => resolve(data));
      socket.on("close", () => resolve(data));
      socket.on("error", (error) => {
        if (data.length > 0) resolve(data);
        else reject(error);
      });
      socket.write(
        "GET /ws HTTP/1.1\r\n" +
          "Host: example.test\r\n" +
          "Upgrade: websocket\r\n" +
          "Connection: Upgrade\r\n" +
          "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n" +
          "Sec-WebSocket-Version: 13\r\n\r\n"
      );
    });

    expect(raw).toContain("501");
    expect(raw).toContain("WebSocket upgrade is not supported");
  });

  it("returns 501 for CONNECT requests", async () => {
    const upstream = await startUpstream((_req, res) => {
      res.statusCode = 200;
      res.end("ok");
    });
    cleanups.push(upstream.close);

    const proxy = await startProxyCapture({ target: upstream.url, port: 0 });
    cleanups.push(proxy.stop);

    const raw = await new Promise<string>((resolve, reject) => {
      const socket = connect(proxy.port, "127.0.0.1");
      let data = "";
      socket.setEncoding("utf8");
      socket.on("data", (chunk) => {
        data += chunk;
        if (data.includes("\r\n\r\n")) {
          socket.destroy();
          resolve(data);
        }
      });
      socket.on("end", () => resolve(data));
      socket.on("close", () => resolve(data));
      socket.on("error", (error) => {
        if (data.length > 0) resolve(data);
        else reject(error);
      });
      socket.write("CONNECT example.test:443 HTTP/1.1\r\nHost: example.test:443\r\n\r\n");
    });

    expect(raw).toContain("501");
    expect(raw).toContain("CONNECT tunneling is not supported");
  });

  it("captures SSE responses as bounded parsed events", async () => {
    const upstream = await startUpstream((_req, res) => {
      res.statusCode = 200;
      res.setHeader("content-type", "text/event-stream");
      res.write("event: hello\n");
      res.write("id: 1\n");
      res.write('data: {"msg":"hi"}\n\n');
      res.write("data: second\n\n");
      res.end();
    });
    cleanups.push(upstream.close);

    const proxy = await startProxyCapture({ target: upstream.url, port: 0 });
    cleanups.push(proxy.stop);

    const response = await fetch(`${proxy.url}/events`);
    const text = await response.text();
    expect(response.status).toBe(200);
    expect(text).toContain("data: second");

    const exchange = proxy.exchanges()[0]!;
    expect(exchange.response.body).toMatchObject({
      kind: "sse",
      contentType: "text/event-stream"
    });
    const body = exchange.response.body as { kind: "sse"; events: Array<{ event?: string; id?: string; data: string }>; truncated?: boolean };
    expect(body.truncated).not.toBe(true);
    expect(body.events[0]).toMatchObject({ event: "hello", id: "1", data: '{"msg":"hi"}' });
    expect(body.events[1]).toMatchObject({ data: "second" });
  });

  it("marks oversized SSE captures as truncated but preserves parsed partial events", async () => {
    const upstream = await startUpstream((_req, res) => {
      res.statusCode = 200;
      res.setHeader("content-type", "text/event-stream");
      res.write("data: first\n\n");
      res.write("data: " + "x".repeat(200) + "\n\n");
      res.end();
    });
    cleanups.push(upstream.close);

    const proxy = await startProxyCapture({ target: upstream.url, port: 0, maxBodyBytes: 32 });
    cleanups.push(proxy.stop);

    const response = await fetch(`${proxy.url}/events`);
    const text = await response.text();
    expect(response.status).toBe(200);
    expect(text).toContain("x".repeat(200));

    const exchange = proxy.exchanges()[0]!;
    expect(exchange.response.body).toMatchObject({ kind: "sse", truncated: true });
    const body = exchange.response.body as { kind: "sse"; events: Array<{ data: string }>; truncated?: boolean };
    expect(body.events.length).toBeGreaterThanOrEqual(1);
    expect(proxy.warnings().some((w) => w.code === "BODY_OMITTED")).toBe(true);
  });

  it("returns 502 and records a warning when upstream is unreachable", async () => {
    const deadServer = createServer();
    await new Promise<void>((resolve) => deadServer.listen(0, "127.0.0.1", resolve));
    const address = deadServer.address();
    if (address === null || typeof address === "string") throw new Error("bad address");
    const deadUrl = `http://127.0.0.1:${address.port}`;
    await new Promise<void>((resolve) => deadServer.close(() => resolve()));

    const proxy = await startProxyCapture({ target: deadUrl, port: 0 });
    cleanups.push(proxy.stop);

    const response = await fetch(`${proxy.url}/down`);
    expect(response.status).toBe(502);
    expect(await response.text()).toContain("Upstream request failed");

    expect(proxy.warnings()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "INVALID_BODY",
          message: expect.stringContaining("Proxy upstream request failed")
        })
      ])
    );
  });

  it("omits configured excluded headers from captured exchanges", async () => {
    const upstream = await startUpstream((req, res) => {
      res.setHeader("x-secret", "response-secret");
      res.end("ok");
    });
    cleanups.push(upstream.close);

    const proxy = await startProxyCapture({
      target: upstream.url,
      port: 0,
      excludeHeaders: ["x-secret", "x-request-secret"]
    });
    cleanups.push(proxy.stop);

    const response = await fetch(`${proxy.url}/headers`, {
      headers: { "x-request-secret": "req-secret", "x-safe": "safe" }
    });
    expect(response.status).toBe(200);

    const exchange = proxy.exchanges()[0]!;
    expect(exchange.request.headers["x-safe"]).toBe("safe");
    expect(exchange.request.headers).not.toHaveProperty("x-request-secret");
    expect(exchange.response.headers).not.toHaveProperty("x-secret");
  });

  it("forwards oversized request bodies but omits them from capture", async () => {
    let received = "";
    const upstream = await startUpstream(async (req, res) => {
      received = await readBody(req);
      res.statusCode = 200;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ ok: true }));
    });
    cleanups.push(upstream.close);

    const proxy = await startProxyCapture({ target: upstream.url, port: 0, maxBodyBytes: 8 });
    cleanups.push(proxy.stop);

    const response = await fetch(`${proxy.url}/big`, {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: "0123456789"
    });

    expect(response.status).toBe(200);
    expect(received).toBe("0123456789"); // forwarded in full
    const exchange = proxy.exchanges()[0]!;
    expect(exchange.request.body).toEqual({
      kind: "omitted",
      reason: "size-limit",
      contentType: "text/plain"
    });
    expect(proxy.warnings()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "BODY_OMITTED",
          message: expect.stringContaining("The full request was still forwarded upstream")
        })
      ])
    );
  });

  it("captures request bodies at exactly the configured limit", async () => {
    let received = "";
    const upstream = await startUpstream(async (req, res) => {
      received = await readBody(req);
      res.statusCode = 200;
      res.end("ok");
    });
    cleanups.push(upstream.close);

    const proxy = await startProxyCapture({ target: upstream.url, port: 0, maxBodyBytes: 5 });
    cleanups.push(proxy.stop);

    const response = await fetch(`${proxy.url}/ok`, {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: "12345"
    });

    expect(response.status).toBe(200);
    expect(received).toBe("12345");
    const exchange = proxy.exchanges()[0]!;
    expect(exchange.request.body).toEqual({
      kind: "text",
      text: "12345",
      contentType: "text/plain"
    });
  });

  it("omits oversized response bodies from capture but still forwards them", async () => {
    const body = "x".repeat(2048);
    const upstream = await startUpstream((_, res) => {
      res.statusCode = 200;
      res.setHeader("content-type", "text/plain");
      res.end(body);
    });
    cleanups.push(upstream.close);

    const proxy = await startProxyCapture({ target: upstream.url, port: 0, maxBodyBytes: 128 });
    cleanups.push(proxy.stop);

    const response = await fetch(`${proxy.url}/big`);
    const text = await response.text();
    expect(response.status).toBe(200);
    expect(text).toBe(body);

    const exchange = proxy.exchanges()[0]!;
    expect(exchange.response.body).toEqual({
      kind: "omitted",
      reason: "size-limit",
      contentType: "text/plain"
    });
    expect(proxy.warnings().some((warning) => warning.code === "BODY_OMITTED")).toBe(true);
  });

  it("enforces allow and deny URL rules", async () => {
    let hit = 0;
    const upstream = await startUpstream((_req, res) => {
      hit += 1;
      res.end("ok");
    });
    cleanups.push(upstream.close);

    const proxy = await startProxyCapture({
      target: upstream.url,
      port: 0,
      deny: ["*/secret*"],
      allow: ["*/allowed*"]
    });
    cleanups.push(proxy.stop);

    const denied = await fetch(`${proxy.url}/secret`);
    expect(denied.status).toBe(403);
    const notAllowed = await fetch(`${proxy.url}/other`);
    expect(notAllowed.status).toBe(403);
    const allowed = await fetch(`${proxy.url}/allowed/path`);
    expect(allowed.status).toBe(200);
    expect(hit).toBe(1);
    expect(proxy.warnings().some((w) => w.message.includes("deny rule"))).toBe(true);
    expect(proxy.warnings().some((w) => w.message.includes("did not match an allow rule"))).toBe(true);
  });

  it("captures binary response bodies", async () => {
    const bytes = Buffer.from([0xde, 0xad, 0xbe, 0xef]);
    const upstream = await startUpstream((_req, res) => {
      res.statusCode = 200;
      res.setHeader("content-type", "application/octet-stream");
      res.end(bytes);
    });
    cleanups.push(upstream.close);

    const proxy = await startProxyCapture({ target: upstream.url, port: 0 });
    cleanups.push(proxy.stop);

    const response = await fetch(`${proxy.url}/bin`);
    expect(response.status).toBe(200);
    const body = Buffer.from(await response.arrayBuffer());
    expect(body.equals(bytes)).toBe(true);

    const exchange = proxy.exchanges()[0]!;
    expect(exchange.response.body).toEqual({
      kind: "binary",
      base64: bytes.toString("base64"),
      contentType: "application/octet-stream"
    });
  });
});
