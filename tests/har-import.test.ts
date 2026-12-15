import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { importHarFile, importHarValue } from "../src/capture/har/importer.js";
import { CaptureError, LimitExceededError, ValidationError } from "../src/errors/index.js";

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

  it("returns an EMPTY_FIXTURE warning when the HAR has no entries", () => {
    const result = importHarValue({ log: { entries: [] } });

    expect(result.exchanges).toEqual([]);
    expect(result.warnings).toEqual([
      expect.objectContaining({ code: "EMPTY_FIXTURE" })
    ]);
  });

  it("rejects HAR files that exceed the entry limit", () => {
    expect(() =>
      importHarValue(
        {
          log: {
            entries: [
              {
                startedDateTime: "2026-01-02T03:04:05.000Z",
                request: { method: "GET", url: "https://api.example.test/1", headers: [] },
                response: { status: 200, headers: [] }
              },
              {
                startedDateTime: "2026-01-02T03:04:06.000Z",
                request: { method: "GET", url: "https://api.example.test/2", headers: [] },
                response: { status: 200, headers: [] }
              }
            ]
          }
        },
        { maxExchanges: 1 }
      )
    ).toThrow(LimitExceededError);
  });

  it("omits oversized response bodies and reports a warning", () => {
    const result = importHarValue({
      log: {
        entries: [
          {
            startedDateTime: "2026-01-02T03:04:05.000Z",
            request: { method: "GET", url: "https://api.example.test/big", headers: [] },
            response: {
              status: 200,
              headers: [{ name: "Content-Type", value: "text/plain" }],
              content: { mimeType: "text/plain", text: "0123456789" }
            }
          }
        ]
      }
    }, { maxBodyBytes: 4 });

    expect(result.exchanges[0]?.response.body).toEqual({
      kind: "omitted",
      reason: "size-limit",
      contentType: "text/plain"
    });
    expect(result.warnings).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: "BODY_OMITTED" })])
    );
  });

  it("imports malformed declared-JSON as text with a warning", () => {
    const result = importHarValue({
      log: {
        entries: [
          {
            startedDateTime: "2026-01-02T03:04:05.000Z",
            request: { method: "GET", url: "https://api.example.test/bad-json", headers: [] },
            response: {
              status: 200,
              headers: [],
              content: { mimeType: "application/json", text: "{not json" }
            }
          }
        ]
      }
    });

    expect(result.exchanges[0]?.response.body).toEqual({
      kind: "text",
      text: "{not json",
      contentType: "application/json"
    });
    expect(result.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "INVALID_BODY", exchangeId: result.exchanges[0]?.id })
      ])
    );
  });

  it("marks missing response content as omitted not-recorded", () => {
    const result = importHarValue({
      log: {
        entries: [
          {
            startedDateTime: "2026-01-02T03:04:05.000Z",
            request: { method: "GET", url: "https://api.example.test/empty", headers: [] },
            response: {
              status: 204,
              headers: [],
              content: { mimeType: "application/json" }
            }
          }
        ]
      }
    });

    expect(result.exchanges[0]?.response.body).toEqual({
      kind: "omitted",
      reason: "not-recorded",
      contentType: "application/json"
    });
  });

  it("preserves binary base64 response bodies for non-text content", () => {
    const bytes = Buffer.from([0, 1, 2, 3, 255]);
    const result = importHarValue({
      log: {
        entries: [
          {
            startedDateTime: "2026-01-02T03:04:05.000Z",
            request: { method: "GET", url: "https://api.example.test/image", headers: [] },
            response: {
              status: 200,
              headers: [],
              content: {
                mimeType: "image/png",
                encoding: "base64",
                text: bytes.toString("base64")
              }
            }
          }
        ]
      }
    });

    expect(result.exchanges[0]?.response.body).toEqual({
      kind: "binary",
      base64: bytes.toString("base64"),
      contentType: "image/png"
    });
  });

  it("keeps params with missing values when encoding form bodies", () => {
    const result = importHarValue({
      log: {
        entries: [
          {
            startedDateTime: "2026-01-02T03:04:05.000Z",
            request: {
              method: "POST",
              url: "https://api.example.test/upload",
              headers: [],
              postData: {
                mimeType: "application/x-www-form-urlencoded",
                params: [
                  { name: "file", fileName: "a.txt" },
                  { name: "note", value: "ok" }
                ]
              }
            },
            response: { status: 200, headers: [] }
          }
        ]
      }
    });

    expect(result.exchanges[0]?.request.body).toEqual({
      kind: "text",
      text: "file=&note=ok",
      contentType: "application/x-www-form-urlencoded"
    });
  });

  it("rejects invalid HAR shapes with field paths", () => {
    expect(() => importHarValue({})).toThrow(ValidationError);
    expect(() => importHarValue({ log: {} })).toThrow(ValidationError);

    try {
      importHarValue({
        log: {
          entries: [
            {
              startedDateTime: "2026-01-02T03:04:05.000Z",
              request: { method: "GET", url: "https://api.example.test", headers: [{ name: "", value: "x" }] },
              response: { status: 200, headers: [] }
            }
          ]
        }
      });
    } catch (error) {
      const validation = error as ValidationError;
      expect(validation.issues[0]?.path.join(".")).toContain("log.entries.0.request.headers.0.name");
    }
  });

  it("imports from a HAR file and rejects unreadable or invalid files", async () => {
    const directory = await mkdtemp(join(tmpdir(), "reprokit-har-"));
    try {
      const filePath = join(directory, "capture.har");
      const har = {
        log: {
          entries: [
            {
              startedDateTime: "2026-01-02T03:04:05.000Z",
              request: { method: "GET", url: "https://api.example.test/ok", headers: [] },
              response: { status: 200, headers: [], content: { mimeType: "application/json", text: "{\"ok\":true}" } }
            }
          ]
        }
      };
      await writeFile(filePath, "\uFEFF" + JSON.stringify(har), "utf8");

      const imported = await importHarFile(filePath);
      expect(imported.sourcePath).toBe(filePath);
      expect(imported.exchanges).toHaveLength(1);

      await expect(importHarFile(join(directory, "missing.har"))).rejects.toMatchObject({
        name: "CaptureError",
        code: "IMPORT_FILE_UNREADABLE"
      });

      await writeFile(join(directory, "bad.har"), "{nope", "utf8");
      await expect(importHarFile(join(directory, "bad.har"))).rejects.toMatchObject({
        name: "CaptureError",
        code: "INVALID_JSON"
      });

      await expect(importHarFile(join(directory, "bad.har"), { maxBytes: 2 })).rejects.toBeInstanceOf(LimitExceededError);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
