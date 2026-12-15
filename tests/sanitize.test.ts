import { describe, expect, it } from "vitest";
import { ConfigurationError } from "../src/errors/index.js";
import { sanitize } from "../src/sanitizer/sanitize.js";

describe("sanitize", () => {
  it("replaces common sensitive fields and preserves unrelated values", () => {
    const input = {
      email: "person@example.com",
      password: "super-secret",
      total: 1200
    };

    const result = sanitize(input, { secret: "test-secret" });

    expect(result.data.email).toMatch(/^user-[a-f0-9]+@example\.test$/);
    expect(result.data).not.toHaveProperty("password");
    expect(result.data.total).toBe(1200);
    expect(result.report.transformedValues).toBe(2);
  });

  it("rejects deeply nested and circular input without a stack overflow", () => {
    let deep: Record<string, unknown> = { email: "person@example.com" };
    for (let index = 0; index < 500; index += 1) {
      deep = { nested: deep };
    }

    expect(() => sanitize(deep, { secret: "deep-secret" })).toThrow(
      /nested deeper than/
    );

    const circular: Record<string, unknown> = { safe: 1 };
    circular["self"] = circular;
    expect(() => sanitize(circular, { secret: "circular-secret" })).toThrow(
      /Circular references/
    );
  });

  it("rejects non-JSON values instead of silently converting them", () => {
    expect(() =>
      sanitize({ when: new Date("2026-01-01T00:00:00.000Z") }, {
        secret: "json-secret"
      })
    ).toThrow(/plain objects/);

    expect(() =>
      sanitize({ map: new Map() }, { secret: "json-secret" })
    ).toThrow(/plain objects/);

    expect(() =>
      sanitize({ missing: undefined }, { secret: "json-secret" })
    ).toThrow(/Only null, strings/);
  });

  it("produces deterministic replacements with the same secret", () => {
    const input = { email: "person@example.com" };
    expect(sanitize(input, { secret: "same" }).data)
      .toEqual(sanitize(input, { secret: "same" }).data);
  });

  it("requires an explicit secret instead of using a hardcoded fallback", () => {
    expect(() => sanitize({ email: "person@example.com" })).toThrow(
      ConfigurationError
    );
  });

  it("supports non-deterministic replacement without a secret", () => {
    const result = sanitize(
      { email: "person@example.com" },
      { deterministic: false }
    );

    expect(result.data.email).toMatch(/^user-[a-f0-9]+@example\.test$/);
    expect(result.report.warnings.join(" ")).toContain("Deterministic");
  });

  it("does not mutate its input", () => {
    const input = {
      email: "person@example.com",
      nested: { password: "secret", keep: true },
      list: [{ phone: "2025550100" }]
    };
    const snapshot = structuredClone(input);

    sanitize(input, { secret: "immutability-check" });

    expect(input).toEqual(snapshot);
  });

  it("does not treat __proto__ as a prototype mutation", () => {
    const input = JSON.parse(
      '{"__proto__":{"email":"person@example.com"},"safe":1}'
    ) as Record<string, unknown>;

    const result = sanitize(input, { secret: "prototype-secret" });

    expect(Object.getPrototypeOf(result.data)).toBe(Object.prototype);
    expect(
      Object.prototype.hasOwnProperty.call(result.data, "__proto__")
    ).toBe(true);
    expect(({} as Record<string, unknown>)["email"]).toBeUndefined();
    const nested = (result.data as Record<string, unknown>)["__proto__"];
    expect(nested).toEqual({
      email: expect.stringMatching(/@example\.test$/)
    });
  });

  it("redacts authorization headers", () => {
    const result = sanitize(
      {
        headers: {
          authorization: "Bearer super-secret-token",
          "content-type": "application/json"
        }
      },
      { secret: "header-secret" }
    );

    expect(result.data.headers.authorization).toBe("[REDACTED]");
    expect(result.data.headers["content-type"]).toBe("application/json");
  });

  it("honors explicit field rules over heuristics", () => {
    const result = sanitize(
      { customerEmail: "person@example.com", notes: "call me" },
      {
        secret: "field-rule-secret",
        fields: {
          customerEmail: "redact",
          notes: "remove"
        }
      }
    );

    expect(result.data.customerEmail).toBe("[REDACTED]");
    expect(result.data).not.toHaveProperty("notes");
  });

  it("reports unclassified email-like values for manual review", () => {
    const result = sanitize(
      { contact: "person@example.com" },
      { secret: "review-secret" }
    );

    expect(result.report.unclassifiedKeys).toContain("contact");
    expect(result.data.contact).toBe("person@example.com");
    expect(result.report.warnings.join(" ")).toContain("heuristic");
  });

  it("reports embedded sensitive patterns in string values for manual review", () => {
    const result = sanitize(
      {
        note: "Contact me at john@example.com",
        details: "Call +1 415 555 1212",
        api: "sk_live_1234567890abcdef",
        auth: "Bearer example-token-value"
      },
      { secret: "review-secret" }
    );

    expect(result.data.note).toBe("Contact me at john@example.com");
    expect(result.data.details).toBe("Call +1 415 555 1212");
    expect(result.data.api).toBe("sk_live_1234567890abcdef");
    expect(result.data.auth).toBe("Bearer example-token-value");

    const kinds = result.report.reviewItems.map((item) => item.kind);
    expect(kinds).toContain("embedded-email");
    expect(kinds).toContain("embedded-phone");
    expect(kinds).toContain("embedded-credential");
    expect(result.report.reviewItems.every((item) => !JSON.stringify(item).includes("john@example.com"))).toBe(true);
  });

  it("does not flag ordinary text as sensitive", () => {
    const result = sanitize(
      {
        message: "Order 12345 shipped on Tuesday",
        count: 3,
        title: "Quarterly planning notes"
      },
      { secret: "review-secret" }
    );

    expect(result.report.reviewItems).toEqual([]);
    expect(result.report.unclassifiedKeys).toEqual([]);
  });
});
