/**
 * One funds refresh: fetch the live `funds.json` and save it to the offline cache.
 *
 * {@link refreshFunds} downloads the whole file every time. {@link refreshFundsWithEtag} first asks
 * the server whether the shown copy changed (`If-None-Match` with its ETag) and gets HTTP 304 (no
 * 1.7 MB body, nothing parsed or saved) when it did not.
 *
 * Pure module: `fetch` and storage are injected, so `node --test` can run it with fakes.
 */

import { HttpStatusError, NetworkError, TimeoutError, type FetchLike } from '../http.ts';
import type { KeyValueStorage } from '../market/cache.ts';
import { readCachedFunds, saveFundsIfNotOlder, type CachedFundsEntry } from './cache.ts';
import { fetchFundsConditional } from './fetch.ts';
import { InvalidFundsDataError, type FundsSnapshot } from './schema.ts';

export type FundsLoadError = NetworkError | TimeoutError | HttpStatusError | InvalidFundsDataError;

export type FundsSources = {
  fetch: FetchLike;
  storage: KeyValueStorage;
  url?: string;
  timeoutMs?: number;
  now?: () => Date;
};

export type FundsRefreshOutcome =
  | { ok: true; snapshot: FundsSnapshot; saved: boolean }
  | { ok: false; error: FundsLoadError };

export type FundsConditionalRefreshOptions = {
  /**
   * The ETag of the snapshot on screen (from the cache entry or the last refresh). Sent as
   * `If-None-Match`; pass it only while that snapshot is the one shown, since a 304 keeps it.
   */
  ifNoneMatch?: string | null;
  /**
   * The `fetchedAt` of the snapshot the cache holds, when known (`null`: none), so saving does not
   * read and parse the 1.7 MB cache again to compare. Left out, the cache is read.
   */
  knownFetchedAt?: string | null;
};

/**
 * What {@link refreshFundsWithEtag} got: `notModified` when the server confirmed the shown copy
 * (keep it; nothing was saved), else the fetched snapshot, whether it was saved, the time it was
 * saved at and its ETag (for the next refresh).
 */
export type FundsConditionalRefreshOutcome =
  | { ok: true; notModified: true; etag: string | null }
  | { ok: true; notModified: false; snapshot: FundsSnapshot; saved: boolean; savedAt: string; etag: string | null }
  | { ok: false; error: FundsLoadError };

/** Narrows anything thrown while loading to one of the typed errors. */
export function toFundsLoadError(error: unknown): FundsLoadError {
  if (
    error instanceof NetworkError ||
    error instanceof TimeoutError ||
    error instanceof HttpStatusError ||
    error instanceof InvalidFundsDataError
  ) {
    return error;
  }
  return new NetworkError(error, 'the fund data');
}

/** Reads the cache, with its ETag; the Funds tab shows it before any network request. Never throws. */
export function loadCachedFunds(sources: Pick<FundsSources, 'storage'>): Promise<CachedFundsEntry | null> {
  return readCachedFunds(sources.storage);
}

/**
 * Fetches the live snapshot (or, with `options.ifNoneMatch`, only what changed since that copy) and
 * caches it as served, with its ETag, unless the cache already holds a newer one. Never throws.
 */
export async function refreshFundsWithEtag(
  sources: FundsSources,
  options: FundsConditionalRefreshOptions = {},
): Promise<FundsConditionalRefreshOutcome> {
  try {
    const fetched = await fetchFundsConditional({
      fetch: sources.fetch,
      url: sources.url,
      timeoutMs: sources.timeoutMs,
      ifNoneMatch: options.ifNoneMatch,
    });
    if (fetched.kind === 'not-modified') return { ok: true, notModified: true, etag: fetched.etag };
    const now = sources.now?.() ?? new Date();
    const saved = await saveFundsIfNotOlder(sources.storage, fetched, now, { knownFetchedAt: options.knownFetchedAt });
    return {
      ok: true,
      notModified: false,
      snapshot: fetched.snapshot,
      saved,
      savedAt: now.toISOString(),
      etag: fetched.etag,
    };
  } catch (error) {
    return { ok: false, error: toFundsLoadError(error) };
  }
}

/** Fetches the live snapshot and caches it unless the cache already holds a newer one. Never throws. */
export async function refreshFunds(sources: FundsSources): Promise<FundsRefreshOutcome> {
  const outcome = await refreshFundsWithEtag(sources);
  if (!outcome.ok) return outcome;
  // Without `ifNoneMatch` the server can't answer 304, so there is always a snapshot.
  if (outcome.notModified) return { ok: false, error: new HttpStatusError(304, 'The fund data') };
  return { ok: true, snapshot: outcome.snapshot, saved: outcome.saved };
}
