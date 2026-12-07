import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import {
  CaptureError,
  LimitExceededError,
  ValidationError
} from "../../errors/index.js";
import { createFixtureId } from "../../ids/index.js";
import { normalizeHeaders } from "../normalizers/headers.js";
import { collectImportWarnings } from "../warnings.js";
import { parseExchange } from "../../schema/exchange.js";
import { formatIssuePath } from "../../schema/format.js";
import { DEFAULT_LIMITS } from "../../config/config.js";
import type {
  CapturedBody,
  CapturedExchange,
  ExchangeHeaders,
  JsonValue,
  OmittedBodyReason
} from "../../types/exchange.js";
import type {
  CaptureImportResult,
  ImportWarning
} from "../../types/fixtures.js";

export interface HarImportOptions {
  maxBytes?: number;
  maxExchanges?: number;
  /** Maximum decoded/decoded-text body size to inline. Larger bodies become omitted. */
  maxBodyBytes?: number;
}

interface HarNameValue {
  name?: unknown;
  value?: unknown;
}

interface HarPostData {
  mimeType?: unknown;
  text?: unknown;
  params?: unknown;
}

interface HarContent {
  size?: unknown;
  mimeType?: unknown;
  text?: unknown;
  encoding?: unknown;
}

interface HarRequest {
  method?: unknown;
  url?: unknown;
  headers?: unknown;
  postData?: unknown;
}

interface HarResponse {
  status?: unknown;
  statusText?: unknown;
  headers?: unknown;
  content?: unknown;
}

interface HarEntry {
  startedDateTime?: unknown;
  time?: unknown;
  request?: unknown;
  response?: unknown;
}

interface HarLog {
  version?: unknown;
  entries?: unknown;
}

interface HarFile {
  log?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function stripBom(contents: string): string {
  return contents.charCodeAt(0) === 0xfeff ? contents.slice(1) : contents;
}

function positiveInteger(value: number | undefined, fallback: number, name: string): number {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value <= 0) {
    throw new ValidationError(`Invalid ${name}: expected a positive integer`, [
      { path: [name], message: "Expected a positive integer", code: "custom" }
    ]);
  }
  return value;
}

function asRecord(value: unknown, path: string[]): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new ValidationError(`Invalid HAR at ${formatIssuePath(path)}: expected an object`, [
      { path, message: "Expected an object", code: "custom" }
    ]);
  }
  return value;
}

function asString(value: unknown, path: string[]): string {
  if (typeof value !== "string") {
    throw new ValidationError(`Invalid HAR at ${formatIssuePath(path)}: expected a string`, [
      { path, message: "Expected a string", code: "custom" }
    ]);
  }
  return value;
}

function asOptionalString(value: unknown, path: string[]): string | undefined {
  if (value === undefined || value === null) return undefined;
  return asString(value, path);
}

function asNumber(value: unknown, path: string[]): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new ValidationError(`Invalid HAR at ${formatIssuePath(path)}: expected a finite number`, [
      { path, message: "Expected a finite number", code: "custom" }
    ]);
  }
  return value;
}

function asArray(value: unknown, path: string[]): unknown[] {
  if (!Array.isArray(value)) {
    throw new ValidationError(`Invalid HAR at ${formatIssuePath(path)}: expected an array`, [
      { path, message: "Expected an array", code: "custom" }
    ]);
  }
  return value;
}

function normalizeHarHeaders(value: unknown, path: string[]): ExchangeHeaders {
  if (value === undefined) return {};
  const entries = asArray(value, path);
  const record: Record<string, string | string[]> = {};

  for (let index = 0; index < entries.length; index += 1) {
    const itemPath = [...path, String(index)];
    const item = asRecord(entries[index], itemPath) as HarNameValue;
    const name = asString(item.name, [...itemPath, "name"]).trim();
    const headerValue = asString(item.value, [...itemPath, "value"]);

    if (name.length === 0) {
      throw new ValidationError(
        `Invalid HAR at ${formatIssuePath([...itemPath, "name"])}: header name must not be empty`,
        [{ path: [...itemPath, "name"], message: "Header name must not be empty", code: "custom" }]
      );
    }

    const existing = record[name];
    if (existing === undefined) {
      record[name] = headerValue;
    } else if (Array.isArray(existing)) {
      existing.push(headerValue);
    } else {
      record[name] = [existing, headerValue];
    }
  }

  try {
    return normalizeHeaders(record);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invalid header";
    throw new ValidationError(`Invalid HAR at ${formatIssuePath(path)}: ${message}`, [
      { path, message, code: "custom" }
    ]);
  }
}

function isJsonMediaType(mediaType: string | undefined): boolean {
  if (mediaType === undefined) return false;
  const normalized = mediaType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  return (
    normalized === "application/json" ||
    normalized.endsWith("+json") ||
    normalized === "text/json"
  );
}

function isTextMediaType(mediaType: string | undefined): boolean {
  if (mediaType === undefined) return false;
  const normalized = mediaType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (normalized.startsWith("text/")) return true;
  return (
    normalized === "application/xml" ||
    normalized.endsWith("+xml") ||
    normalized === "application/javascript" ||
    normalized === "application/x-www-form-urlencoded" ||
    normalized === "image/svg+xml"
  );
}

function decodeBase64(value: string, path: string[]): string {
  try {
    // HAR base64 content is binary-safe; decode to UTF-8 text when possible.
    // If it isn't valid UTF-8, Buffer will still produce a string; callers may
    // choose to treat it as binary when appropriate.
    return Buffer.from(value, "base64").toString("utf8");
  } catch {
    throw new ValidationError(
      `Invalid HAR at ${formatIssuePath(path)}: content.text is not valid base64`,
      [{ path, message: "Expected valid base64 content", code: "custom" }]
    );
  }
}

function makeOmitted(reason: OmittedBodyReason, contentType?: string): CapturedBody {
  return contentType === undefined
    ? { kind: "omitted", reason }
    : { kind: "omitted", reason, contentType };
}

function makeTextBody(text: string, contentType?: string): CapturedBody {
  return contentType === undefined
    ? { kind: "text", text }
    : { kind: "text", text, contentType };
}

function parseJsonText(text: string): JsonValue | undefined {
  try {
    return JSON.parse(text) as JsonValue;
  } catch {
    return undefined;
  }
}

function bodyFromText(
  text: string,
  contentType: string | undefined,
  path: string[],
  maxBodyBytes: number,
  warnings: ImportWarning[],
  exchangeId: string,
  label: "request" | "response"
): CapturedBody | undefined {
  const bytes = Buffer.byteLength(text, "utf8");
  if (bytes > maxBodyBytes) {
    warnings.push({
      code: "BODY_OMITTED",
      message:
        `Exchange ${exchangeId} ${label} body was ${bytes} bytes and exceeded the inline limit of ${maxBodyBytes} bytes. The body was omitted.`,
      exchangeId
    });
    return makeOmitted("size-limit", contentType);
  }

  if (text.length === 0) {
    return contentType === undefined ? undefined : makeTextBody("", contentType);
  }

  if (isJsonMediaType(contentType)) {
    const parsed = parseJsonText(text);
    if (parsed !== undefined) {
      return contentType === undefined
        ? { kind: "json", value: parsed }
        : { kind: "json", value: parsed, contentType };
    }
    // Fall through to text when JSON is malformed but content exists.
    warnings.push({
      code: "INVALID_BODY",
      message:
        `Exchange ${exchangeId} ${label} body was declared as JSON but could not be parsed. It was imported as text.`,
      exchangeId
    });
    return makeTextBody(text, contentType);
  }

  if (isTextMediaType(contentType) || contentType === undefined) {
    // Opportunistically parse JSON when it looks like JSON.
    const trimmed = text.trimStart();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      const parsed = parseJsonText(text);
      if (parsed !== undefined) {
        return contentType === undefined
          ? { kind: "json", value: parsed }
          : { kind: "json", value: parsed, contentType };
      }
    }
    return makeTextBody(text, contentType);
  }

  // Non-text content with decoded text is unusual; keep as binary metadata by
  // storing a base64 encoding of the UTF-8 bytes.
  return {
    kind: "binary",
    base64: Buffer.from(text, "utf8").toString("base64"),
    ...(contentType === undefined ? {} : { contentType })
  };
}

function encodeParams(params: unknown[], path: string[]): string {
  const search = new URLSearchParams();
  for (let index = 0; index < params.length; index += 1) {
    const itemPath = [...path, String(index)];
    const item = asRecord(params[index], itemPath);
    const name = asString(item["name"], [...itemPath, "name"]);
    const value = item["value"];
    if (value === undefined || value === null) {
      // HAR allows params without value (e.g. file uploads); preserve name only.
      search.append(name, "");
      continue;
    }
    search.append(name, asString(value, [...itemPath, "value"]));
  }
  return search.toString();
}

function parseRequestBody(
  request: Record<string, unknown>,
  path: string[],
  maxBodyBytes: number,
  warnings: ImportWarning[],
  exchangeId: string
): CapturedBody | undefined {
  const postDataValue = request["postData"];
  if (postDataValue === undefined || postDataValue === null) return undefined;

  const postData = asRecord(postDataValue, [...path, "postData"]) as HarPostData;
  const contentType = asOptionalString(postData.mimeType, [...path, "postData", "mimeType"]);
  const text = postData.text;

  if (typeof text === "string") {
    return bodyFromText(
      text,
      contentType,
      [...path, "postData", "text"],
      maxBodyBytes,
      warnings,
      exchangeId,
      "request"
    );
  }

  if (text !== undefined && text !== null) {
    asString(text, [...path, "postData", "text"]);
  }

  const paramsValue = postData.params;
  if (Array.isArray(paramsValue) && paramsValue.length > 0) {
    const encoded = encodeParams(paramsValue, [...path, "postData", "params"]);
    const effectiveType = contentType ?? "application/x-www-form-urlencoded";
    return bodyFromText(
      encoded,
      effectiveType,
      [...path, "postData", "params"],
      maxBodyBytes,
      warnings,
      exchangeId,
      "request"
    );
  }

  return undefined;
}

function parseResponseBody(
  response: Record<string, unknown>,
  path: string[],
  maxBodyBytes: number,
  warnings: ImportWarning[],
  exchangeId: string
): CapturedBody | undefined {
  const contentValue = response["content"];
  if (contentValue === undefined || contentValue === null) return undefined;

  const content = asRecord(contentValue, [...path, "content"]) as HarContent;
  const contentType = asOptionalString(content.mimeType, [...path, "content", "mimeType"]);
  const encoding = asOptionalString(content.encoding, [...path, "content", "encoding"]);
  const text = content.text;

  if (text === undefined || text === null) {
    return contentType === undefined ? undefined : makeOmitted("not-recorded", contentType);
  }

  const rawText = asString(text, [...path, "content", "text"]);
  if (encoding !== undefined && encoding.toLowerCase() === "base64") {
    // Keep as binary when content type is not clearly textual/JSON.
    if (isJsonMediaType(contentType) || isTextMediaType(contentType) || contentType === undefined) {
      const decoded = decodeBase64(rawText, [...path, "content", "text"]);
      return bodyFromText(decoded, contentType, [...path, "content", "text"], maxBodyBytes, warnings, exchangeId, "response");
    }

    const bytes = Buffer.byteLength(rawText, "utf8"); // approximate encoded size guard
    if (bytes > maxBodyBytes) {
      warnings.push({
        code: "BODY_OMITTED",
        message:
          `Exchange ${exchangeId} response binary body exceeded the inline limit and was omitted.`,
        exchangeId
      });
      return makeOmitted("size-limit", contentType);
    }

    // Validate base64 by decoding.
    Buffer.from(rawText, "base64");
    return {
      kind: "binary",
      base64: rawText.replace(/\s+/g, ""),
      ...(contentType === undefined ? {} : { contentType })
    };
  }

  return bodyFromText(rawText, contentType, [...path, "content", "text"], maxBodyBytes, warnings, exchangeId, "response");
}

function normalizeEntry(
  value: unknown,
  index: number,
  options: { maxBodyBytes: number }
): { exchange: CapturedExchange; warnings: ImportWarning[] } {
  const path = ["log", "entries", String(index)];
  const entry = asRecord(value, path) as HarEntry;
  const request = asRecord(entry.request, [...path, "request"]) as HarRequest;
  const response = asRecord(entry.response, [...path, "response"]) as HarResponse;

  const method = asString(request.method, [...path, "request", "method"]);
  const url = asString(request.url, [...path, "request", "url"]);
  const startedDateTime = asString(
    entry.startedDateTime,
    [...path, "startedDateTime"]
  );

  const id = createFixtureId({ method, url, timestamp: startedDateTime });
  const warnings: ImportWarning[] = [];

  const requestHeaders = normalizeHarHeaders(request.headers, [...path, "request", "headers"]);
  const responseHeaders = normalizeHarHeaders(response.headers, [...path, "response", "headers"]);
  const requestBody = parseRequestBody(request as Record<string, unknown>, [...path, "request"], options.maxBodyBytes, warnings, id);
  const responseBody = parseResponseBody(response as Record<string, unknown>, [...path, "response"], options.maxBodyBytes, warnings, id);

  const status = asNumber(response.status, [...path, "response", "status"]);
  const statusText = asOptionalString(response.statusText, [...path, "response", "statusText"]);
  const timeValue = entry.time;
  const durationMs =
    timeValue === undefined || timeValue === null
      ? undefined
      : Math.max(0, Math.round(asNumber(timeValue, [...path, "time"])));

  const exchange = parseExchange(
    {
      id,
      timestamp: startedDateTime,
      source: "har",
      request: {
        method,
        url,
        headers: requestHeaders,
        ...(requestBody === undefined ? {} : { body: requestBody })
      },
      response: {
        status,
        headers: responseHeaders,
        ...(statusText === undefined ? {} : { statusText }),
        ...(responseBody === undefined ? {} : { body: responseBody }),
        ...(durationMs === undefined ? {} : { durationMs })
      }
    },
    formatIssuePath(path)
  );

  warnings.unshift(...collectImportWarnings(exchange));
  return { exchange, warnings };
}

export function importHarValue(
  value: unknown,
  options: HarImportOptions = {}
): CaptureImportResult {
  const maxExchanges = positiveInteger(
    options.maxExchanges,
    DEFAULT_LIMITS.maxExchangesPerImport,
    "maxExchanges"
  );
  const maxBodyBytes = positiveInteger(
    options.maxBodyBytes,
    DEFAULT_LIMITS.maxBodyBytes,
    "maxBodyBytes"
  );

  const root = asRecord(value, []);
  const log = asRecord(root["log"], ["log"]) as HarLog;
  const entries = asArray(log["entries"], ["log", "entries"]);

  if (entries.length > maxExchanges) {
    throw new LimitExceededError(
      `HAR contains ${entries.length} entries, exceeding the limit of ${maxExchanges}.`,
      {
        details: {
          found: entries.length,
          limit: maxExchanges,
          setting: "limits.maxExchangesPerImport"
        }
      }
    );
  }

  const exchanges: CapturedExchange[] = [];
  const warnings: ImportWarning[] = [];
  const seenIds = new Set<string>();

  for (let index = 0; index < entries.length; index += 1) {
    const { exchange, warnings: entryWarnings } = normalizeEntry(entries[index], index, {
      maxBodyBytes
    });

    if (seenIds.has(exchange.id)) {
      warnings.push({
        code: "DUPLICATE_ENTRY_SKIPPED",
        message:
          `HAR entry ${index} produced duplicate fixture id ${exchange.id}; the entry was skipped. Ensure request method, URL, and startedDateTime are distinct for distinct captures.`,
        exchangeId: exchange.id
      });
      continue;
    }

    seenIds.add(exchange.id);
    exchanges.push(exchange);
    warnings.push(...entryWarnings);
  }

  if (exchanges.length === 0) {
    warnings.unshift({
      code: "EMPTY_FIXTURE",
      message: "The imported HAR file contains no exchanges."
    });
  }

  return { exchanges, warnings };
}

export async function importHarFile(
  filePath: string,
  options: HarImportOptions = {}
): Promise<CaptureImportResult> {
  const absolutePath = resolve(filePath);
  const maxBytes = positiveInteger(
    options.maxBytes,
    DEFAULT_LIMITS.maxImportBytes,
    "maxBytes"
  );

  let fileSize: number;
  try {
    const info = await stat(absolutePath);
    if (!info.isFile()) {
      throw new CaptureError(`Import path is not a file: ${absolutePath}`, {
        code: "IMPORT_NOT_A_FILE",
        details: { path: absolutePath }
      });
    }
    fileSize = info.size;
  } catch (error) {
    if (error instanceof CaptureError) throw error;
    throw new CaptureError(`Could not access import file: ${absolutePath}`, {
      cause: error,
      code: "IMPORT_FILE_UNREADABLE",
      details: { path: absolutePath }
    });
  }

  if (fileSize > maxBytes) {
    throw new LimitExceededError(
      `Import file is ${fileSize} bytes, exceeding the limit of ${maxBytes} bytes: ${absolutePath}`,
      {
        details: {
          path: absolutePath,
          found: fileSize,
          limit: maxBytes,
          setting: "limits.maxImportBytes"
        }
      }
    );
  }

  let contents: string;
  try {
    contents = await readFile(absolutePath, "utf8");
  } catch (error) {
    throw new CaptureError(`Could not read import file: ${absolutePath}`, {
      cause: error,
      code: "IMPORT_FILE_UNREADABLE",
      details: { path: absolutePath }
    });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(stripBom(contents));
  } catch (error) {
    const detail = error instanceof Error ? error.message : "unknown parse error";
    throw new CaptureError(`Invalid JSON in HAR file ${absolutePath}: ${detail}`, {
      code: "INVALID_JSON",
      details: { path: absolutePath }
    });
  }

  const result = importHarValue(parsed, options);
  return { ...result, sourcePath: absolutePath };
}
