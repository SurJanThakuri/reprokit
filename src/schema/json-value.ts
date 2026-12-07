import type { JsonValue } from "../types/exchange.js";

export interface JsonValueProblem {
  /** Path relative to the validated value. */
  path: (string | number)[];
  message: string;
}

const DEFAULT_MAX_DEPTH = 100;
const DEFAULT_MAX_NODES = 1_000_000;

type Frame =
  | {
      kind: "visit";
      value: unknown;
      path: (string | number)[];
      depth: number;
    }
  | {
      kind: "leave";
      value: object;
    };

function isPlainObject(value: object): boolean {
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * Iteratively validate that a value is JSON-compatible. This deliberately
 * avoids recursive schemas so deeply nested untrusted input produces a
 * validation error instead of a stack overflow.
 */
export function findJsonValueProblem(
  root: unknown,
  maxDepth = DEFAULT_MAX_DEPTH,
  maxNodes = DEFAULT_MAX_NODES
): JsonValueProblem | undefined {
  const stack: Frame[] = [{ kind: "visit", value: root, path: [], depth: 0 }];
  const active = new WeakSet<object>();
  let nodes = 0;

  while (stack.length > 0) {
    const frame = stack.pop()!;

    if (frame.kind === "leave") {
      active.delete(frame.value);
      continue;
    }

    nodes += 1;
    if (nodes > maxNodes) {
      return {
        path: frame.path,
        message: `JSON value exceeds the maximum node count of ${maxNodes}`
      };
    }

    if (frame.depth > maxDepth) {
      return {
        path: frame.path,
        message: `JSON value is nested deeper than ${maxDepth} levels`
      };
    }

    const value = frame.value;

    if (value === null || typeof value === "string" || typeof value === "boolean") {
      continue;
    }

    if (typeof value === "number") {
      if (!Number.isFinite(value)) {
        return {
          path: frame.path,
          message: "JSON numbers must be finite"
        };
      }
      continue;
    }

    if (typeof value !== "object") {
      return {
        path: frame.path,
        message:
          "Only null, strings, finite numbers, booleans, arrays, and plain objects are supported"
      };
    }

    if (active.has(value)) {
      return {
        path: frame.path,
        message: "Circular references are not valid JSON"
      };
    }

    if (Object.getOwnPropertySymbols(value).length > 0) {
      return {
        path: frame.path,
        message: "Symbol keys are not valid JSON"
      };
    }

    active.add(value);

    if (Array.isArray(value)) {
      stack.push({ kind: "leave", value });
      for (let index = value.length - 1; index >= 0; index -= 1) {
        stack.push({
          kind: "visit",
          value: value[index],
          path: [...frame.path, index],
          depth: frame.depth + 1
        });
      }
      continue;
    }

    if (!isPlainObject(value)) {
      return {
        path: frame.path,
        message: "Only plain objects are valid JSON values"
      };
    }

    stack.push({ kind: "leave", value });
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record);
    for (let index = keys.length - 1; index >= 0; index -= 1) {
      const key = keys[index]!;
      stack.push({
        kind: "visit",
        value: record[key],
        path: [...frame.path, key],
        depth: frame.depth + 1
      });
    }
  }

  return undefined;
}

export type ValidatedJsonValue = JsonValue;
