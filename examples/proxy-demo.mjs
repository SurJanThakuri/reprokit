import { createServer } from "node:http";
import { startProxyCapture } from "../dist/index.js";

/**
 * Tiny local demo: starts an upstream API, captures it through the proxy,
 * and prints the captured exchange. Run after `yarn build`:
 *
 *   node examples/proxy-demo.mjs
 */
const upstream = createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (url.pathname === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, service: "demo" }));
    return;
  }
  res.writeHead(404, { "content-type": "application/json" });
  res.end(JSON.stringify({ error: "not_found" }));
});

await new Promise((resolve) => upstream.listen(0, "127.0.0.1", resolve));
const upstreamPort = upstream.address().port;
const target = `http://127.0.0.1:${upstreamPort}`;

const proxy = await startProxyCapture({ target, host: "127.0.0.1", port: 0 });
try {
  const response = await fetch(`${proxy.url}/health?source=demo`, {
    headers: { "x-demo": "1" }
  });
  console.log("proxied status:", response.status);
  console.log(await response.text());
  console.log("captured exchanges:", JSON.stringify(proxy.exchanges(), null, 2));
} finally {
  await proxy.stop();
  await new Promise((resolve) => upstream.close(resolve));
}
