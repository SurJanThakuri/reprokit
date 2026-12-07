import { describe, expect, it } from "vitest";
import { importHarValue } from "../src/capture/har/importer.js";
import { ValidationError } from "../src/errors/index.js";

describe("HAR import", () => {
  it("imports a minimal HAR entry into a normalized exchange", () => {
    const result = importHarValue({
      log: {
        version: "1.2",
        entries: [
          {
            startedDateTime: "2026-01-02T03:04:05.000Z",
            time: 12.4,
            request: {
              method: "GET",
              url: "https://api.example.test/users?limit=10",
              headers: [{ name: "Accept", value: "application/json" }]
            },
            response: {
              status: 200,
              statusText: "OK",
              headers: [{ name: "Content-Type", value: "application/json" }],
              content: {
                mimeType: "application/json",
                text: "{\"id\":1}"
              }
            }
          }
        ]
      }
    });

    expect(result.exchanges).toHaveLength(1);
    const exchange = result.exchanges[0]!;
    expect(exchange.source).toBe("har");
    expect(exchange.request.method).toBe("GET");
    expect(exchange.request.headers["accept"]).toBe("application/json");
    expect(exchange.response.status).toBe(200);
    expect(exchange.response.durationMs).toBe(12);
    expect(exchange.response.body).toEqual({
      kind: "json",
      value: { id: 1 },
      contentType: "application/json"
    });
  });

  it("decodes base64 response content", () => {
    const result = importHarValue({
      log: {
        entries: [
          {
            startedDateTime: "2026-01-02T03:04:05.000Z",
            request: {
              method: "GET",
              url: "https://api.example.test/text",
              headers: []
            },
            response: {
              status: 200,
              headers: [],
              content: {
                mimeType: "text/plain",
                encoding: "base64",
                text: Buffer.from("hello world", "utf8").toString("base64")
              }
            }
          }
        ]
      }
    });

    expect(result.exchanges[0]?.response.body).toEqual({
      kind: "text",
      text: "hello world",
      contentType: "text/plain"
    });
  });

  it("reports malformed entries with a path", () => {
    expect(() =>
      importHarValue({
        log: {
          entries: [
            {
              startedDateTime: "2026-01-02T03:04:05.000Z",
              request: { method: "GET", url: "https://api.example.test" },
              response: { status: "oops", headers: [] }
            }
          ]
        }
      })
    ).toThrow(ValidationError);

    try {
      importHarValue({
        log: {
          entries: [
            {
              startedDateTime: "2026-01-02T03:04:05.000Z",
              request: { method: "GET", url: "https://api.example.test" },
              response: { status: "oops", headers: [] }
            }
          ]
        }
      });
    } catch (error) {
      const validation = error as ValidationError;
      expect(validation.issues[0]?.path.join(".")).toContain("log.entries.0.response.status");
    }
  });

  it("imports form params when postData.text is missing", () => {
    const result = importHarValue({
      log: {
        entries: [
          {
            startedDateTime: "2026-01-02T03:04:05.000Z",
            request: {
              method: "POST",
              url: "https://api.example.test/login",
              headers: [],
              postData: {
                mimeType: "application/x-www-form-urlencoded",
                params: [
                  { name: "email", value: "a@example.test" },
                  { name: "remember", value: "1" }
                ]
              }
            },
            response: { status: 204, headers: [], content: {} }
          }
        ]
      }
    });

    expect(result.exchanges[0]?.request.body).toEqual({
      kind: "text",
      text: "email=a%40example.test&remember=1",
      contentType: "application/x-www-form-urlencoded"
    });
  });

  it("warns and skips duplicate generated IDs", () => {
    const entry = {
      startedDateTime: "2026-01-02T03:04:05.000Z",
      request: {
        method: "GET",
        url: "https://api.example.test/users",
        headers: []
      },
      response: { status: 200, headers: [], content: { mimeType: "application/json", text: "{}" } }
    };

    const result = importHarValue({ log: { entries: [entry, entry] } });

    expect(result.exchanges).toHaveLength(1);
    expect(result.warnings.some((w) => w.code === "DUPLICATE_ENTRY_SKIPPED")).toBe(true);
  });
});
