/**
 * One refresh: fetch the live snapshot and save it to the offline cache.
 *
 * Pure module: `fetch` and storage are injected, so `node --test` can run it with fakes.
 */

import { readCachedMarket, saveMarketIfNotOlder, type CachedMarket, type KeyValueStorage } from './cache.ts';
import { fetchMarket, HttpStatusError, NetworkError, TimeoutError, type FetchLike } from './fetch.ts';
import { InvalidMarketDataError, UnsupportedSchemaError, type MarketSnapshot } from './schema.ts';

export type MarketLoadError =
  | NetworkError
  | TimeoutError
  | HttpStatusError
  | UnsupportedSchemaError
  | InvalidMarketDataError;

export type MarketSources = {
  fetch: FetchLike;
  storage: KeyValueStorage;
  url?: string;
  timeoutMs?: number;
  now?: () => Date;
};

export type RefreshOutcome =
  | { ok: true; snapshot: MarketSnapshot; saved: boolean }
  | { ok: false; error: MarketLoadError };

/** Narrows anything thrown while loading to one of the typed errors. */
export function toMarketLoadError(error: unknown): MarketLoadError {
  if (
    error instanceof NetworkError ||
    error instanceof TimeoutError ||
    error instanceof HttpStatusError ||
    error instanceof UnsupportedSchemaError ||
    error instanceof InvalidMarketDataError
  ) {
    return error;
  }
  return new NetworkError(error);
}

/** Reads the cache first; launch shows this before any network request. Never throws. */
export function loadCachedMarket(sources: Pick<MarketSources, 'storage'>): Promise<CachedMarket | null> {
  return readCachedMarket(sources.storage);
}

/** Fetches the live snapshot and caches it unless the cache already holds a newer one. Never throws. */
export async function refreshMarket(sources: MarketSources): Promise<RefreshOutcome> {
  try {
    const fetched = await fetchMarket({ fetch: sources.fetch, url: sources.url, timeoutMs: sources.timeoutMs });
    const saved = await saveMarketIfNotOlder(sources.storage, fetched, sources.now?.() ?? new Date());
    return { ok: true, snapshot: fetched.snapshot, saved };
  } catch (error) {
    return { ok: false, error: toMarketLoadError(error) };
  }
}
