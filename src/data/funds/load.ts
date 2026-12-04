/**
 * One funds refresh: fetch the live `funds.json` and save it to the offline cache.
 *
 * Pure module: `fetch` and storage are injected, so `node --test` can run it with fakes.
 */

import { HttpStatusError, NetworkError, TimeoutError, type FetchLike } from '../http.ts';
import type { KeyValueStorage } from '../market/cache.ts';
import { readCachedFunds, saveFundsIfNotOlder, type CachedFunds } from './cache.ts';
import { fetchFunds } from './fetch.ts';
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

/** Reads the cache; the Funds tab shows it before any network request. Never throws. */
export function loadCachedFunds(sources: Pick<FundsSources, 'storage'>): Promise<CachedFunds | null> {
  return readCachedFunds(sources.storage);
}

/** Fetches the live snapshot and caches it unless the cache already holds a newer one. Never throws. */
export async function refreshFunds(sources: FundsSources): Promise<FundsRefreshOutcome> {
  try {
    const fetched = await fetchFunds({ fetch: sources.fetch, url: sources.url, timeoutMs: sources.timeoutMs });
    const saved = await saveFundsIfNotOlder(sources.storage, fetched, sources.now?.() ?? new Date());
    return { ok: true, snapshot: fetched.snapshot, saved };
  } catch (error) {
    return { ok: false, error: toFundsLoadError(error) };
  }
}
