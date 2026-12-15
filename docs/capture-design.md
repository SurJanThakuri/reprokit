# Streaming capture design (WebSocket / SSE)

This note records the current policy and a safe path for future capture support.

## Current policy (v0.1.1)

- **CONNECT**: rejected with `501` on the server `connect` event. No tunnel is established.
- **WebSocket upgrade**: rejected with `501` on the server `upgrade` event. No upgrade is forwarded.
- **SSE / streaming HTTP responses**: forwarded to the client. Capture buffers only up to `maxBodyBytes`; when exceeded, the exchange stores an omitted `size-limit` body marker and a warning. The stream is not truncated.

The proxy never forwards a truncated body and never buffers an oversized body for capture.

## Why WS/SSE are different

- WebSocket is bidirectional and frame-based; an HTTP request/response fixture is the wrong model.
- SSE is one-way but long-lived; recording the full stream can be unbounded and may contain many event messages.
- Both can carry sensitive tokens in headers, query params, or message payloads.

## Safe design for future support

### WebSocket

1. **Model**: add a `CapturedWebSocket` record (separate from `CapturedExchange`) with handshake metadata + ordered frames `{direction, timestamp, opcode, body, truncated}`.
2. **Limits**: `maxFrameBytes`, `maxFrames`, `maxSessionBytes`, `maxDurationMs`; stop recording (or close with an explicit policy) when limits are hit.
3. **Sanitization**: sanitize handshake headers/query/cookies like HTTP; sanitize frame text/JSON payloads with the same rule engine; mark binary frames as omitted unless explicitly allowed.
4. **Forwarding policy**: default deny unless capture policy is configured; never silently drop frames.
5. **CLI**: `--capture-websocket=off|metadata|frames` (default off).

### SSE

1. **Model**: represent as an HTTP exchange whose response body is `kind: "sse"` with parsed events (`id`, `event`, `data`, `retry`) and truncation metadata.
2. **Limits**: `maxEvents`, `maxEventBytes`, total `maxBodyBytes`; keep forwarding while recording a bounded prefix/summary.
3. **Sanitization**: sanitize `data` as text/JSON; preserve event structure.
4. **Forwarding**: always forward; never buffer unboundedly.
5. **CLI**: `--capture-sse=off|metadata|events` (default off).

## Non-goals

- MITM TLS interception.
- Transparent capture without explicit proxy configuration.
- Claiming captured streams are safe to share without review.


