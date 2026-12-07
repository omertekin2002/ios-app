/**
 * One refresh: fetch the live snapshot and save it to the offline cache.
 *
 * {@link refreshMarket} downloads the whole file every time. {@link refreshMarketWithEtag} first asks
 * the server whether the shown copy changed (`If-None-Match` with its ETag) and gets HTTP 304 (no
 * body, nothing parsed or saved) when it did not.
 *
 * Pure module: `fetch` and storage are injected, so `node --test` can run it with fakes.
 */

import { readCachedMarket, saveMarketIfNotOlder, type CachedMarketEntry, type KeyValueStorage } from './cache.ts';
import { fetchMarketConditional, HttpStatusError, NetworkError, TimeoutError, type FetchLike } from './fetch.ts';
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

export type ConditionalRefreshOptions = {
  /**
   * The ETag of the snapshot on screen (from the cache entry or the last refresh). Sent as
   * `If-None-Match`; pass it only while that snapshot is the one shown, since a 304 keeps it.
   */
  ifNoneMatch?: string | null;
  /**
   * The `generatedAt` of the snapshot the cache holds, when known (`null`: none), so saving does
   * not read and parse the cache again to compare. Left out, the cache is read.
   */
  knownGeneratedAt?: string | null;
};

/**
 * What {@link refreshMarketWithEtag} got: `notModified` when the server confirmed the shown copy
 * (keep it; nothing was saved), else the fetched snapshot, whether it was saved, the time it was
 * saved at and its ETag (for the next refresh).
 */
export type ConditionalRefreshOutcome =
  | { ok: true; notModified: true; etag: string | null }
  | { ok: true; notModified: false; snapshot: MarketSnapshot; saved: boolean; savedAt: string; etag: string | null }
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

/** Reads the cache first, with its ETag; launch shows this before any network request. Never throws. */
export function loadCachedMarket(sources: Pick<MarketSources, 'storage'>): Promise<CachedMarketEntry | null> {
  return readCachedMarket(sources.storage);
}

/**
 * Fetches the live snapshot (or, with `options.ifNoneMatch`, only what changed since that copy) and
 * caches it, with its ETag, unless the cache already holds a newer one. Never throws.
 */
export async function refreshMarketWithEtag(
  sources: MarketSources,
  options: ConditionalRefreshOptions = {},
): Promise<ConditionalRefreshOutcome> {
  try {
    const fetched = await fetchMarketConditional({
      fetch: sources.fetch,
      url: sources.url,
      timeoutMs: sources.timeoutMs,
      ifNoneMatch: options.ifNoneMatch,
    });
    if (fetched.kind === 'not-modified') return { ok: true, notModified: true, etag: fetched.etag };
    const now = sources.now?.() ?? new Date();
    const saved = await saveMarketIfNotOlder(sources.storage, fetched, now, {
      knownGeneratedAt: options.knownGeneratedAt,
    });
    return {
      ok: true,
      notModified: false,
      snapshot: fetched.snapshot,
      saved,
      savedAt: now.toISOString(),
      etag: fetched.etag,
    };
  } catch (error) {
    return { ok: false, error: toMarketLoadError(error) };
  }
}

/** Fetches the live snapshot and caches it unless the cache already holds a newer one. Never throws. */
export async function refreshMarket(sources: MarketSources): Promise<RefreshOutcome> {
  const outcome = await refreshMarketWithEtag(sources);
  if (!outcome.ok) return outcome;
  // Without `ifNoneMatch` the server can't answer 304, so there is always a snapshot.
  if (outcome.notModified) return { ok: false, error: new HttpStatusError(304) };
  return { ok: true, snapshot: outcome.snapshot, saved: outcome.saved };
}
