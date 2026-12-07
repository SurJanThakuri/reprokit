import { describe, expect, it } from "vitest";
import {
  ValidationError
} from "../src/errors/index.js";
import {
  getHeader,
  getHeaderValues,
  normalizeHeaders
} from "../src/capture/normalizers/headers.js";
import {
  parseExchange,
  parseExchanges,
  validateExchange
} from "../src/schema/exchange.js";
import { makeExchange } from "./helpers.js";

function captureValidationError(action: () => unknown): ValidationError {
  try {
    action();
  } catch (error) {
    expect(error).toBeInstanceOf(ValidationError);
    return error as ValidationError;
  }
  throw new Error("Expected a ValidationError");
}

describe("exchange validation", () => {
  it("normalizes methods and header names", () => {
    const exchange = parseExchange({
      ...makeExchange(),
      request: {
        method: "post",
        url: "https://api.example.test/users",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json"
        }
      }
    });

    expect(exchange.request.method).toBe("POST");
    expect(exchange.request.headers).toEqual({
      "content-type": "application/json",
      accept: "application/json"
    });
  });

  it("preserves repeated headers as arrays", () => {
    const exchange = parseExchange({
      ...makeExchange(),
      response: {
        status: 200,
        headers: {
          "Set-Cookie": ["a=1; Path=/", "b=2; Path=/"]
        }
      }
    });

    expect(getHeaderValues(exchange.response.headers, "set-cookie")).toEqual([
      "a=1; Path=/",
      "b=2; Path=/"
    ]);
    expect(getHeader(exchange.response.headers, "set-cookie")).toBe(
      "a=1; Path=/"
    );
  });

  it("rejects header values containing control characters", () => {
    const error = captureValidationError(() =>
      parseExchange({
        ...makeExchange(),
        request: {
          method: "GET",
          url: "https://api.example.test/injection",
          headers: {
            "x-test": "safe",
            "x-evil": "value\r\nx-injected: yes"
          }
        }
      })
    );

    expect(error.message).toContain("control characters");
    expect(error.issues.some((issue) => issue.path.includes("x-evil"))).toBe(true);
  });

  it("preserves header names such as __proto__ as own properties", () => {
    const headers = JSON.parse(
      '{"__proto__":"legacy-value","content-type":"text/plain"}'
    ) as Record<string, string>;

    const exchange = parseExchange({
      ...makeExchange(),
      request: {
        method: "GET",
        url: "https://api.example.test/legacy",
        headers
      }
    });

    expect(Object.getPrototypeOf(exchange.request.headers)).toBe(Object.prototype);
    expect(
      Object.prototype.hasOwnProperty.call(
        exchange.request.headers,
        "__proto__"
      )
    ).toBe(true);
    expect(exchange.request.headers["__proto__"]).toBe("legacy-value");
    expect(JSON.stringify(exchange.request.headers)).toContain(
      '"__proto__":"legacy-value"'
    );
  });

  it("rejects duplicate header names that differ only by case", () => {
    const error = captureValidationError(() =>
      parseExchange({
        ...makeExchange(),
        request: {
          method: "GET",
          url: "https://api.example.test/",
          headers: {
            "Content-Type": "application/json",
            "content-type": "text/plain"
          }
        }
      })
    );

    expect(error.message).toContain("ignoring case");
    expect(error.message).toContain("array value");
  });

  it("rejects duplicate casing when normalizing headers directly", () => {
    expect(
      normalizeHeaders({
        "X-Test": "one",
        "x-test": "two"
      })
    ).toEqual({ "x-test": ["one", "two"] });
  });

  it("accepts JSON, text, binary, and omitted bodies", () => {
    const json = parseExchange(
      makeExchange({
        requestBody: {
          kind: "json",
          value: { nested: [{ id: 1 }, null, true] },
          contentType: "application/json"
        },
        responseBody: { kind: "text", text: "hello" }
      })
    );
    expect(json.request.body).toEqual({
      kind: "json",
      value: { nested: [{ id: 1 }, null, true] },
      contentType: "application/json"
    });

    const binary = parseExchange(
      makeExchange({
        responseBody: { kind: "binary", base64: "aGVsbG8=", sizeBytes: 5 }
      })
    );
    expect(binary.response.body?.kind).toBe("binary");

    const omitted = parseExchange(
      makeExchange({
        responseBody: {
          kind: "omitted",
          reason: "size-limit",
          sizeBytes: 20_000_000,
          truncated: true
        }
      })
    );
    expect(omitted.response.body).toMatchObject({
      kind: "omitted",
      reason: "size-limit",
      truncated: true
    });
  });

  it("rejects invalid binary base64 bodies", () => {
    const error = captureValidationError(() =>
      parseExchange(
        makeExchange({
          responseBody: { kind: "binary", base64: "not base64!" }
        })
      )
    );
    expect(error.message).toContain("base64");
  });

  it("rejects unknown body discriminators and fields", () => {
    expect(() =>
      parseExchange({
        ...makeExchange(),
        response: {
          status: 200,
          headers: {},
          body: { kind: "stream", chunks: [] }
        }
      })
    ).toThrow(ValidationError);

    expect(() =>
      parseExchange({
        ...makeExchange(),
        response: {
          status: 200,
          headers: {},
          body: { kind: "text", text: "ok", unexpected: true }
        }
      })
    ).toThrow(ValidationError);
  });

  it("rejects non-JSON values in JSON bodies", () => {
    expect(() =>
      parseExchange(
        makeExchange({
          responseBody: {
            kind: "json",
            value: { count: Number.NaN }
          }
        })
      )
    ).toThrow(ValidationError);
  });

  it("reports deeply nested and circular JSON bodies without stack overflow", () => {
    let deep: unknown = "leaf";
    for (let index = 0; index < 5000; index += 1) {
      deep = { next: deep };
    }

    try {
      parseExchange({
        ...makeExchange(),
        response: {
          status: 200,
          headers: {},
          body: { kind: "json", value: deep }
        }
      });
      throw new Error("Expected validation to fail");
    } catch (error) {
      expect(error).toBeInstanceOf(ValidationError);
      expect((error as Error).message).toMatch(/deeper than|node count/);
    }

    const circular: Record<string, unknown> = {};
    circular["self"] = circular;
    expect(() =>
      parseExchange({
        ...makeExchange(),
        response: {
          status: 200,
          headers: {},
          body: { kind: "json", value: circular }
        }
      })
    ).toThrowError(/Circular references/);
  });

  it("rejects embedded URL credentials", () => {
    const error = captureValidationError(() =>
      parseExchange(
        makeExchange({ url: "https://user:password@api.example.test/private" })
      )
    );
    expect(error.message).toContain("embedded credentials");
  });

  it("rejects non-HTTP URLs", () => {
    expect(() =>
      parseExchange(makeExchange({ url: "ftp://api.example.test/file" }))
    ).toThrow(ValidationError);
    expect(() =>
      parseExchange(makeExchange({ url: "not a url" }))
    ).toThrow(ValidationError);
  });

  it("rejects invalid status codes and unknown top-level fields", () => {
    expect(() =>
      parseExchange(makeExchange({ status: 99 }))
    ).toThrow(ValidationError);
    expect(() =>
      parseExchange(makeExchange({ status: 600 }))
    ).toThrow(ValidationError);
    expect(() =>
      parseExchange({ ...makeExchange(), unexpected: true })
    ).toThrow(ValidationError);
  });

  it("requires timestamps with an explicit timezone", () => {
    expect(() =>
      parseExchange(makeExchange({ timestamp: "2026-01-02T03:04:05" }))
    ).toThrow(ValidationError);
    expect(
      parseExchange(makeExchange({ timestamp: "2026-01-02T05:04:05+02:00" }))
        .timestamp
    ).toBe("2026-01-02T05:04:05+02:00");
  });

  it("rejects unsafe fixture ids", () => {
    const error = captureValidationError(() =>
      parseExchange(makeExchange({ id: "../../etc/passwd" }))
    );
    expect(error.issues.some((issue) => issue.path.includes("id"))).toBe(true);
  });

  it("reports every invalid exchange with indexed paths", () => {
    const error = captureValidationError(() =>
      parseExchanges([
        makeExchange(),
        makeExchange({ id: "bad id", status: 999 })
      ])
    );

    expect(error.issues.some((issue) =>
      issue.path.join(".").startsWith("exchanges[1]")
    )).toBe(true);
    expect(error.message).toContain("exchanges[1]");
  });

  it("returns structured success and failure from validateExchange", () => {
    expect(validateExchange(makeExchange()).success).toBe(true);

    const failure = validateExchange({ id: "x" });
    expect(failure.success).toBe(false);
    if (!failure.success) {
      expect(failure.issues.length).toBeGreaterThan(0);
      expect(failure.issues.every((issue) => issue.code.length > 0)).toBe(true);
    }
  });

  it("rejects non-array input to parseExchanges", () => {
    const error = captureValidationError(() => parseExchanges({}));
    expect(error.issues[0]?.path).toEqual(["exchanges"]);
  });
});
