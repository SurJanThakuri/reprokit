import { DuplicateFixtureError } from "../errors/index.js";
import { parseExchange } from "../schema/exchange.js";
import type { CapturedExchange, CaptureSource } from "../types/exchange.js";
import type { FixtureFilter } from "../types/fixtures.js";

function asArray<T>(value: T | readonly T[]): readonly T[] {
  return Array.isArray(value) ? value : [value as T];
}

function matchesFilter(
  exchange: CapturedExchange,
  filter: FixtureFilter
): boolean {
  if (filter.method !== undefined) {
    const methods = asArray(filter.method).map((method) => method.toUpperCase());
    if (!methods.includes(exchange.request.method)) return false;
  }

  if (filter.status !== undefined) {
    const statuses = asArray(filter.status);
    if (!statuses.includes(exchange.response.status)) return false;
  }

  if (filter.source !== undefined) {
    const sources = asArray<CaptureSource>(filter.source);
    if (!sources.includes(exchange.source)) return false;
  }

  if (filter.url !== undefined) {
    if (filter.url instanceof RegExp) {
      filter.url.lastIndex = 0;
      if (!filter.url.test(exchange.request.url)) return false;
    } else if (exchange.request.url !== filter.url) {
      return false;
    }
  }

  return true;
}

/**
 * Ordered, duplicate-safe fixture collection. Batch additions are atomic: if
 * any exchange is invalid or duplicates an existing ID, nothing is added.
 */
export class FixtureCollection implements Iterable<CapturedExchange> {
  readonly #exchanges = new Map<string, CapturedExchange>();

  constructor(exchanges: readonly CapturedExchange[] = []) {
    this.addMany(exchanges);
  }

  get size(): number {
    return this.#exchanges.size;
  }

  has(id: string): boolean {
    return this.#exchanges.has(id);
  }

  get(id: string): CapturedExchange | undefined {
    return this.#exchanges.get(id);
  }

  add(exchange: CapturedExchange): this {
    this.addMany([exchange]);
    return this;
  }

  addMany(exchanges: readonly CapturedExchange[]): this {
    const parsed = exchanges.map((exchange, index) =>
      parseExchange(exchange, `exchanges[${index}]`)
    );

    const batchIds = new Set<string>();
    for (const exchange of parsed) {
      if (this.#exchanges.has(exchange.id)) {
        throw new DuplicateFixtureError(exchange.id, "in the collection");
      }
      if (batchIds.has(exchange.id)) {
        throw new DuplicateFixtureError(exchange.id, "within the batch");
      }
      batchIds.add(exchange.id);
    }

    for (const exchange of parsed) {
      this.#exchanges.set(exchange.id, exchange);
    }
    return this;
  }

  delete(id: string): boolean {
    return this.#exchanges.delete(id);
  }

  clear(): void {
    this.#exchanges.clear();
  }

  toArray(): CapturedExchange[] {
    return [...this.#exchanges.values()];
  }

  filter(filter: FixtureFilter): CapturedExchange[] {
    return this.toArray().filter((exchange) => matchesFilter(exchange, filter));
  }

  [Symbol.iterator](): IterableIterator<CapturedExchange> {
    return this.#exchanges.values();
  }
}
