import { createHmac, randomBytes } from "node:crypto";
import {
  ConfigurationError,
  ValidationError
} from "../errors/index.js";
import { findJsonValueProblem } from "../schema/json-value.js";
import { formatIssuePath } from "../schema/format.js";
import type {
  SanitizationAction,
  SanitizationReport,
  SanitizationResult
} from "../types/sanitization.js";

export interface SanitizeOptions {
  fields?: Record<string, SanitizationAction>;
  /** Required when deterministic replacements are enabled. */
  secret?: string;
  deterministic?: boolean;
}

const SENSITIVE_KEY_HINTS = [
  "password",
  "token",
  "secret",
  "authorization",
  "cookie",
  "email",
  "phone",
  "mobile"
];

function stableToken(value: string, secret: string): string {
  return createHmac("sha256", secret).update(value).digest("hex").slice(0, 12);
}

function randomToken(): string {
  return randomBytes(12).toString("hex");
}

function replacement(
  value: unknown,
  action: SanitizationAction,
  token: string
): unknown {
  switch (action) {
    case "email":
      return `user-${token.slice(0, 8)}@example.test`;
    case "phone":
      return `202555${token.slice(0, 4).replace(/[a-f]/g, "0")}`;
    case "remove":
      return undefined;
    case "redact":
      return "[REDACTED]";
  }
}

/**
 * Recursively transform an arbitrary JSON value according to field rules and
 * conservative key heuristics. The input object is not mutated.
 *
 * Detection is heuristic and must not be treated as proof of anonymization.
 */
export function sanitize<T>(input: T, options: SanitizeOptions = {}): SanitizationResult<T> {
  const deterministic = options.deterministic ?? true;

  let makeToken: (value: string) => string;
  if (deterministic) {
    const secret = options.secret;
    if (secret === undefined || secret === "") {
      throw new ConfigurationError(
        "Deterministic sanitization requires an explicit secret. " +
          "Set sanitization.secret, pass options.secret, or use REPROKIT_SANITIZATION_SECRET. " +
          "If reproducibility is not needed, explicitly disable deterministic mode.",
        {
          details: {
            setting: "sanitization.secret",
            environmentVariable: "REPROKIT_SANITIZATION_SECRET"
          }
        }
      );
    }
    makeToken = (value) => stableToken(value, secret);
  } else {
    makeToken = () => randomToken();
  }

  const report: SanitizationReport = {
    scannedValues: 0,
    transformedValues: 0,
    unclassifiedKeys: [],
    warnings: [
      "Field-name detection is heuristic. Review all exported fixtures; this is not a guarantee of anonymization."
    ]
  };

  if (!deterministic) {
    report.warnings.push(
      "Deterministic replacement is disabled. Synthetic values will differ between runs and cannot be correlated across fixtures."
    );
  }

  const problem = findJsonValueProblem(input);
  if (problem !== undefined) {
    const issuePath = problem.path.map((segment) => String(segment));
    throw new ValidationError(
      `Invalid sanitization input at ${formatIssuePath(issuePath)}: ${problem.message}`,
      [
        {
          path: issuePath,
          message: problem.message,
          code: "custom"
        }
      ]
    );
  }

  const walk = (value: unknown): unknown => {
    if (Array.isArray(value)) {
      return value.map((item) => walk(item));
    }

    if (value === null || typeof value !== "object") return value;

    const output: Record<string, unknown> = {};
    const setOutput = (key: string, childValue: unknown): void => {
      // Use an own data property so keys such as "__proto__" cannot alter the
      // output prototype or be silently dropped.
      Object.defineProperty(output, key, {
        value: childValue,
        enumerable: true,
        configurable: true,
        writable: true
      });
    };
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      report.scannedValues += 1;
      const lowerKey = key.toLowerCase();
      const explicit = options.fields?.[key];
      const inferred = SENSITIVE_KEY_HINTS.some((hint) => lowerKey.includes(hint));
      const action =
        explicit ??
        (inferred
          ? lowerKey.includes("email")
            ? "email"
            : lowerKey.includes("phone") || lowerKey.includes("mobile")
              ? "phone"
              : lowerKey.includes("password")
                ? "remove"
                : "redact"
          : undefined);

      if (action === undefined && child !== null && typeof child === "object") {
        setOutput(key, walk(child));
        continue;
      }

      if (action === undefined) {
        if (typeof child === "string" && /@/.test(child)) {
          report.unclassifiedKeys.push(key);
        }
        setOutput(key, child);
        continue;
      }

      report.transformedValues += 1;
      const transformed = replacement(
        child,
        action,
        makeToken(String(child))
      );
      if (transformed !== undefined) {
        setOutput(key, transformed);
      }
    }
    return output;
  };

  return {
    data: walk(input) as T,
    report
  };
}
