import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { startProxyCapture } from "../src/capture/proxy/proxy.js";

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

  it("rejects oversized request bodies with 413 to avoid truncated forwarding", async () => {
    let received = "";
    const upstream = await startUpstream(async (req, res) => {
      received = await readBody(req);
      res.statusCode = 200;
      res.end("ok");
    });
    cleanups.push(upstream.close);

    const proxy = await startProxyCapture({ target: upstream.url, port: 0, maxBodyBytes: 8 });
    cleanups.push(proxy.stop);

    const response = await fetch(`${proxy.url}/big`, {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: "0123456789"
    });

    expect(response.status).toBe(413);
    expect(received).toBe(""); // not forwarded
    expect(proxy.warnings().some((warning) => warning.code === "BODY_OMITTED")).toBe(true);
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
});
