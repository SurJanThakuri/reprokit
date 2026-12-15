import { describe, expect, it } from "vitest";
import {
  CaptureError,
  ConfigurationError,
  DuplicateFixtureError,
  ExportError,
  FixtureError,
  LimitExceededError,
  ReproKitError,
  ValidationError
} from "../src/errors/index.js";

describe("errors", () => {
  it("uses a stable default code and the concrete class name", () => {
    const error = new ReproKitError("something failed");

    expect(error.name).toBe("ReproKitError");
    expect(error.code).toBe("REPROKIT_ERROR");
    expect(error.details).toBeUndefined();
    expect(error.cause).toBeUndefined();
  });

  it("serializes the fields that are present", () => {
    const error = new ReproKitError("something failed", {
      details: { field: "email" }
    });

    expect(error.toJSON()).toEqual({
      name: "ReproKitError",
      code: "REPROKIT_ERROR",
      message: "something failed",
      details: { field: "email" }
    });
    expect(JSON.parse(JSON.stringify(error))).toEqual(error.toJSON());
  });

  it("serializes an Error cause without leaking its stack", () => {
    const error = new ConfigurationError("bad config", {
      cause: new TypeError("invalid input")
    });
    const serialized = error.toJSON();

    expect(serialized.cause).toEqual({ name: "TypeError", message: "invalid input" });
    expect(JSON.stringify(serialized)).not.toContain("at ");
  });

  it("omits a non-Error cause from the serialized form", () => {
    const error = new CaptureError("bad capture", { cause: "plain string" });

    expect(error.toJSON().cause).toBeUndefined();
    expect(JSON.stringify(error)).not.toContain("plain string");
  });

  it("assigns the documented default codes for each subclass", () => {
    expect(new ConfigurationError("x").code).toBe("CONFIGURATION_ERROR");
    expect(new CaptureError("x").code).toBe("CAPTURE_ERROR");
    expect(new LimitExceededError("x").code).toBe("LIMIT_EXCEEDED");
    expect(new ExportError("x").code).toBe("EXPORT_ERROR");
    expect(new FixtureError("x").code).toBe("FIXTURE_ERROR");
    expect(new ValidationError("x", []).code).toBe("VALIDATION_ERROR");
  });

  it("allows subclasses to override their default code", () => {
    const capture = new CaptureError("x", { code: "UNSUPPORTED_FIXTURE_FORMAT" });
    const exported = new ExportError("x", { code: "WRITE_FAILED" });
    const fixture = new FixtureError("x", { code: "NOT_FOUND" });

    expect(capture.code).toBe("UNSUPPORTED_FIXTURE_FORMAT");
    expect(exported.code).toBe("WRITE_FAILED");
    expect(fixture.code).toBe("NOT_FOUND");
  });

  it("exposes validation issues on the error and in its details", () => {
    const issues = [
      { path: ["request", "url"], message: "Required", code: "invalid_type" }
    ];
    const error = new ValidationError("invalid exchange", issues);

    expect(error.issues).toBe(issues);
    expect(error.details).toEqual({ issues });
    expect(error.toJSON().details).toEqual({ issues });
  });

  it("describes duplicate fixtures with and without context", () => {
    const plain = new DuplicateFixtureError("rk_abc");
    const contextual = new DuplicateFixtureError("rk_abc", "in file a.json");

    expect(plain.code).toBe("DUPLICATE_FIXTURE_ID");
    expect(plain.fixtureId).toBe("rk_abc");
    expect(plain.message).toBe(
      'Duplicate fixture id "rk_abc". Generate a new id with createFixtureId() or remove the duplicate.'
    );
    expect(plain.details).toEqual({ fixtureId: "rk_abc" });
    expect(contextual.message).toContain('Duplicate fixture id "rk_abc" in file a.json.');
  });
});
