/**
 * futuresyield's history archive for one market: the URL, the fetch, the offline cache and one
 * refresh, following `fetch.ts`, `cache.ts` and `load.ts` for `market.json`.
 *
 * Each market has its own versioned cache key (`vade.history.USDTRY.v1`). Reading the cache never
 * throws: a missing, corrupt or unreadable entry counts as no cache. Writing never throws either: at
 * a few hundred KB the web build's localStorage may refuse it, and the detail screen must still work.
 *
 * Pure module: `fetch` and storage are injected, so `node --test` can run it with fakes.
 */

import { FETCH_TIMEOUT_MS, fetchJson, HttpStatusError, NetworkError, TimeoutError, type FetchLike } from '../http.ts';
import type { KeyValueStorage } from './cache.ts';
import {
  InvalidHistoryDataError,
  latestHistoryDate,
  parseMarketHistory,
  UnsupportedHistorySchemaError,
  type MarketHistory,
} from './history.ts';

/** Where futuresyield publishes one market's archive, e.g. `historyUrl('USDTRY')`. */
export const HISTORY_BASE_URL = 'https://omertekin2002.github.io/futuresyield/data/history/markets/';

export function historyUrl(marketKey: string): string {
  return `${HISTORY_BASE_URL}${encodeURIComponent(marketKey)}.json`;
}

/** The cache key for one market's archive, versioned so a later entry shape can use a new key. */
export function historyCacheKey(marketKey: string): string {
  return `vade.history.${marketKey}.v1`;
}

export type HistoryLoadError =
  | NetworkError
  | TimeoutError
  | HttpStatusError
  | UnsupportedHistorySchemaError
  | InvalidHistoryDataError;

export type FetchedHistory = { raw: unknown; history: MarketHistory };

/**
 * Downloads and reads one market's archive.
 *
 * @throws {NetworkError | TimeoutError | HttpStatusError | UnsupportedHistorySchemaError | InvalidHistoryDataError}
 */
export async function fetchMarketHistory(options: {
  fetch: FetchLike;
  marketKey: string;
  url?: string;
  timeoutMs?: number;
}): Promise<FetchedHistory> {
  const raw = await fetchJson({
    fetch: options.fetch,
    url: options.url ?? historyUrl(options.marketKey),
    timeoutMs: options.timeoutMs ?? FETCH_TIMEOUT_MS,
    subject: 'the history archive',
    invalidJson: () => new InvalidHistoryDataError('$', 'the response is not valid JSON'),
  });
  return { raw, history: parseMarketHistory(raw, options.marketKey) };
}

export type CachedHistory = { snapshot: MarketHistory; savedAt: string };

/** The cached archive for `marketKey`, or `null` when there is no usable one. Never throws. */
export async function readCachedHistory(storage: KeyValueStorage, marketKey: string): Promise<CachedHistory | null> {
  try {
    const text = await storage.getItem(historyCacheKey(marketKey));
    if (text === null) return null;
    const entry = JSON.parse(text) as { savedAt?: unknown; raw?: unknown } | null;
    if (typeof entry !== 'object' || entry === null || typeof entry.savedAt !== 'string') return null;
    return { snapshot: parseMarketHistory(entry.raw, marketKey), savedAt: entry.savedAt };
  } catch {
    return null;
  }
}

/** True when `candidate` ends on an earlier archived day than `current`, so it must not replace it. */
export function isOlderHistory(candidate: MarketHistory, current: MarketHistory): boolean {
  return (latestHistoryDate(candidate) ?? '') < (latestHistoryDate(current) ?? '');
}

/**
 * Saves a freshly fetched archive unless the cache already holds a newer one. Returns whether it was
 * saved; a storage failure (e.g. a full localStorage) is `false`, not thrown.
 */
export async function saveHistoryIfNotOlder(
  storage: KeyValueStorage,
  fetched: FetchedHistory,
  now: Date = new Date(),
): Promise<boolean> {
  const marketKey = fetched.history.market;
  const cached = await readCachedHistory(storage, marketKey);
  if (cached !== null && isOlderHistory(fetched.history, cached.snapshot)) return false;
  try {
    await storage.setItem(historyCacheKey(marketKey), JSON.stringify({ savedAt: now.toISOString(), raw: fetched.raw }));
    return true;
  } catch {
    return false;
  }
}

export type HistorySources = {
  fetch: FetchLike;
  storage: KeyValueStorage;
  /** Overrides {@link historyUrl}, for tests. */
  url?: (marketKey: string) => string;
  timeoutMs?: number;
  now?: () => Date;
};

export type HistoryRefreshOutcome =
  | { ok: true; snapshot: MarketHistory; saved: boolean }
  | { ok: false; error: HistoryLoadError };

/** Narrows anything thrown while loading to one of the typed errors. */
export function toHistoryLoadError(error: unknown): HistoryLoadError {
  if (
    error instanceof NetworkError ||
    error instanceof TimeoutError ||
    error instanceof HttpStatusError ||
    error instanceof UnsupportedHistorySchemaError ||
    error instanceof InvalidHistoryDataError
  ) {
    return error;
  }
  return new NetworkError(error, 'the history archive');
}

/** Reads the cache for `marketKey`; shown before any network request. Never throws. */
export function loadCachedHistory(sources: Pick<HistorySources, 'storage'>, marketKey: string): Promise<CachedHistory | null> {
  return readCachedHistory(sources.storage, marketKey);
}

/** Fetches `marketKey`'s archive and caches it unless the cache holds a newer one. Never throws. */
export async function refreshHistory(sources: HistorySources, marketKey: string): Promise<HistoryRefreshOutcome> {
  try {
    const fetched = await fetchMarketHistory({
      fetch: sources.fetch,
      marketKey,
      url: sources.url?.(marketKey),
      timeoutMs: sources.timeoutMs,
    });
    const saved = await saveHistoryIfNotOlder(sources.storage, fetched, sources.now?.() ?? new Date());
    return { ok: true, snapshot: fetched.history, saved };
  } catch (error) {
    return { ok: false, error: toHistoryLoadError(error) };
  }
}
