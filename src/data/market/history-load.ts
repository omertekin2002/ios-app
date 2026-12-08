/**
 * futuresyield's history archive for one market: the URL, the fetch, the offline cache and one
 * refresh, following `fetch.ts`, `cache.ts` and `load.ts` for `market.json`.
 *
 * Each market has its own versioned cache key (`vade.history.USDTRY.v1`). Reading the cache never
 * throws: a missing, corrupt or unreadable entry counts as no cache. Writing never throws either: at
 * a few hundred KB the web build's localStorage may refuse it, and the detail screen must still work.
 *
 * {@link refreshHistory} downloads the whole file every time. {@link refreshHistoryWithEtag} first
 * asks the server whether the shown copy changed (`If-None-Match` with its ETag) and gets HTTP 304
 * (no body, nothing parsed or saved) when it did not.
 *
 * Pure module: `fetch` and storage are injected, so `node --test` can run it with fakes.
 */

import {
  FETCH_TIMEOUT_MS,
  fetchJson,
  fetchJsonConditional,
  HttpStatusError,
  NetworkError,
  TimeoutError,
  type FetchLike,
} from '../http.ts';
import { cacheEntryText, entryEtag, type KeyValueStorage } from './cache.ts';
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

export type ConditionalFetchedHistory =
  | { kind: 'not-modified'; etag: string | null }
  | (FetchedHistory & { kind: 'ok'; rawJson: string; etag: string | null });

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

/**
 * {@link fetchMarketHistory} that revalidates the app's copy: with `ifNoneMatch` an HTTP 304 answer
 * returns `not-modified` without reading or parsing the body.
 *
 * @throws {NetworkError | TimeoutError | HttpStatusError | UnsupportedHistorySchemaError | InvalidHistoryDataError}
 */
export async function fetchMarketHistoryConditional(options: {
  fetch: FetchLike;
  marketKey: string;
  url?: string;
  timeoutMs?: number;
  ifNoneMatch?: string | null;
}): Promise<ConditionalFetchedHistory> {
  const result = await fetchJsonConditional({
    fetch: options.fetch,
    url: options.url ?? historyUrl(options.marketKey),
    timeoutMs: options.timeoutMs ?? FETCH_TIMEOUT_MS,
    subject: 'the history archive',
    invalidJson: () => new InvalidHistoryDataError('$', 'the response is not valid JSON'),
    ifNoneMatch: options.ifNoneMatch,
  });
  if (result.kind === 'not-modified') return result;
  return {
    kind: 'ok',
    raw: result.data,
    rawJson: result.raw,
    history: parseMarketHistory(result.data, options.marketKey),
    etag: result.etag,
  };
}

export type CachedHistory = { snapshot: MarketHistory; savedAt: string; etag?: string | null };

/** A cache entry as read, with its ETag (`null` when it has none). */
export type CachedHistoryEntry = { snapshot: MarketHistory; savedAt: string; etag: string | null };

/**
 * Reads a stored entry's text (what {@link historyCacheKey} holds) synchronously. `null` when it is
 * not a usable entry. Never throws.
 */
export function parseCachedHistoryEntry(text: string, marketKey: string): CachedHistoryEntry | null {
  try {
    const entry: unknown = JSON.parse(text);
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return null;
    const record = entry as Record<string, unknown>;
    if (typeof record.savedAt !== 'string') return null;
    return {
      snapshot: parseMarketHistory(record.raw, marketKey),
      savedAt: record.savedAt,
      etag: entryEtag(record),
    };
  } catch {
    return null;
  }
}

/** The cached archive for `marketKey`, or `null` when there is no usable one. Never throws. */
export async function readCachedHistory(storage: KeyValueStorage, marketKey: string): Promise<CachedHistoryEntry | null> {
  try {
    const text = await storage.getItem(historyCacheKey(marketKey));
    if (text === null) return null;
    return parseCachedHistoryEntry(text, marketKey);
  } catch {
    return null;
  }
}

/** True when `candidate` ends on an earlier archived day than `current`, so it must not replace it. */
export function isOlderHistory(candidate: MarketHistory, current: MarketHistory): boolean {
  return (latestHistoryDate(candidate) ?? '') < (latestHistoryDate(current) ?? '');
}

export type SaveHistoryOptions = {
  /**
   * The latest archived date the cache holds, when the caller already knows it (`null`: none), so
   * the cache is not read and parsed again just to compare. Left out, the cache is read.
   */
  knownLatestDate?: string | null;
};

/**
 * Saves a freshly fetched archive unless the cache already holds a newer one. Returns whether it was
 * saved; a storage failure (e.g. a full localStorage) is `false`, not thrown.
 *
 * `fetched.rawJson` (the body as served) is stored as is when given, instead of serializing
 * `fetched.raw` again; `fetched.etag` is stored with it.
 */
export async function saveHistoryIfNotOlder(
  storage: KeyValueStorage,
  fetched: { raw: unknown; history: MarketHistory; rawJson?: string; etag?: string | null },
  now: Date = new Date(),
  options: SaveHistoryOptions = {},
): Promise<boolean> {
  const marketKey = fetched.history.market;
  const { knownLatestDate } = options;
  if (knownLatestDate === undefined) {
    const cached = await readCachedHistory(storage, marketKey);
    if (cached !== null && isOlderHistory(fetched.history, cached.snapshot)) return false;
  } else if (knownLatestDate !== null && (latestHistoryDate(fetched.history) ?? '') < knownLatestDate) {
    return false;
  }
  try {
    const rawJson: string | undefined = fetched.rawJson ?? JSON.stringify(fetched.raw);
    await storage.setItem(historyCacheKey(marketKey), cacheEntryText(now.toISOString(), fetched.etag, rawJson));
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

export type ConditionalHistoryRefreshOptions = {
  /** The ETag of the archive on screen, sent as `If-None-Match`. */
  ifNoneMatch?: string | null;
  /** The latest archived date the cache holds, when known (`null`: none). */
  knownLatestDate?: string | null;
};

export type ConditionalHistoryRefreshOutcome =
  | { ok: true; notModified: true; etag: string | null }
  | { ok: true; notModified: false; snapshot: MarketHistory; saved: boolean; savedAt: string; etag: string | null }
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
export function loadCachedHistory(
  sources: Pick<HistorySources, 'storage'>,
  marketKey: string,
): Promise<CachedHistoryEntry | null> {
  return readCachedHistory(sources.storage, marketKey);
}

/**
 * Fetches `marketKey`'s archive (or, with `options.ifNoneMatch`, only what changed since that copy)
 * and caches it, with its ETag, unless the cache holds a newer one. Never throws.
 */
export async function refreshHistoryWithEtag(
  sources: HistorySources,
  marketKey: string,
  options: ConditionalHistoryRefreshOptions = {},
): Promise<ConditionalHistoryRefreshOutcome> {
  try {
    const fetched = await fetchMarketHistoryConditional({
      fetch: sources.fetch,
      marketKey,
      url: sources.url?.(marketKey),
      timeoutMs: sources.timeoutMs,
      ifNoneMatch: options.ifNoneMatch,
    });
    if (fetched.kind === 'not-modified') return { ok: true, notModified: true, etag: fetched.etag };
    const now = sources.now?.() ?? new Date();
    const saved = await saveHistoryIfNotOlder(sources.storage, fetched, now, {
      knownLatestDate: options.knownLatestDate,
    });
    return {
      ok: true,
      notModified: false,
      snapshot: fetched.history,
      saved,
      savedAt: now.toISOString(),
      etag: fetched.etag,
    };
  } catch (error) {
    return { ok: false, error: toHistoryLoadError(error) };
  }
}

/** Fetches `marketKey`'s archive and caches it unless the cache holds a newer one. Never throws. */
export async function refreshHistory(sources: HistorySources, marketKey: string): Promise<HistoryRefreshOutcome> {
  const outcome = await refreshHistoryWithEtag(sources, marketKey);
  if (!outcome.ok) return outcome;
  if (outcome.notModified) return { ok: false, error: new HttpStatusError(304, 'The history archive') };
  return { ok: true, snapshot: outcome.snapshot, saved: outcome.saved };
}
