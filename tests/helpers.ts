import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  CapturedBody,
  CapturedExchange,
  CaptureSource,
  ExchangeHeaders
} from "../src/types/exchange.js";

export async function createTempDir(prefix = "reprokit-test-"): Promise<string> {
  return mkdtemp(join(tmpdir(), prefix));
}

export async function removeTempDir(directory: string): Promise<void> {
  await rm(directory, { recursive: true, force: true });
}

export interface MakeExchangeOptions {
  id?: string;
  method?: string;
  url?: string;
  status?: number;
  source?: CaptureSource;
  timestamp?: string;
  requestHeaders?: ExchangeHeaders;
  requestBody?: CapturedBody;
  responseHeaders?: ExchangeHeaders;
  responseBody?: CapturedBody;
  durationMs?: number;
}

export function makeExchange(
  options: MakeExchangeOptions = {}
): CapturedExchange {
  return {
    id: options.id ?? "rk_test_fixture",
    timestamp: options.timestamp ?? "2026-01-02T03:04:05.000Z",
    source: options.source ?? "json",
    request: {
      method: options.method ?? "GET",
      url: options.url ?? "https://api.example.test/users/1",
      headers: options.requestHeaders ?? {
        accept: "application/json"
      },
      ...(options.requestBody === undefined
        ? {}
        : { body: options.requestBody })
    },
    response: {
      status: options.status ?? 200,
      headers: options.responseHeaders ?? {
        "content-type": "application/json"
      },
      ...(options.responseBody === undefined
        ? {}
        : { body: options.responseBody }),
      ...(options.durationMs === undefined
        ? {}
        : { durationMs: options.durationMs })
    }
  };
}
