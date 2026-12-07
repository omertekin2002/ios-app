/**
 * The funds offline cache: the last good `funds.json` exactly as served, plus when it was saved and
 * the server's ETag for it (when it sent one), so the next refresh can ask "changed since?" instead
 * of downloading 1.7 MB again.
 *
 * Storage is injected (AsyncStorage in the app, a Map in tests). Reading never throws: an entry that
 * is missing, corrupt or rejected by the reader counts as no cache. Writing never throws either: at
 * about 1.7 MB the web build's localStorage may refuse it, and the Funds tab must still work.
 * Saving stores the body as served instead of serializing the parsed file again, and compares with
 * the cached copy without reading every fund in it (or without reading it at all, when the caller
 * knows its `fetchedAt`). An entry saved before ETags were stored reads with no ETag.
 *
 * Pure module: no React Native imports, so `node --test` can run it directly.
 */

import { cacheEntryText, entryEtag, type KeyValueStorage } from '../market/cache.ts';
import { parseFundsSnapshot, readFundsTopLevel, type FundsSnapshot } from './schema.ts';

/** Versioned, so a later change to the entry's shape can use a new key instead of misreading. */
export const FUNDS_CACHE_KEY = 'vade.funds.v1';

export type CachedFunds = {
  snapshot: FundsSnapshot;
  savedAt: string;
  /** The server's ETag for the saved copy; `null` or absent when there is none. */
  etag?: string | null;
};

/** A cache entry as read, with its ETag (`null` when it has none). */
export type CachedFundsEntry = {
  snapshot: FundsSnapshot;
  savedAt: string;
  etag: string | null;
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The stored entry object, or `null` when the text is not JSON or not an object with a string `savedAt`. */
function entryOf(text: string): (Record<string, unknown> & { savedAt: string }) | null {
  const entry: unknown = JSON.parse(text);
  return isObject(entry) && typeof entry.savedAt === 'string' ? (entry as Record<string, unknown> & { savedAt: string }) : null;
}

/**
 * Reads a stored entry's text (what {@link FUNDS_CACHE_KEY} holds) synchronously, e.g. for a store
 * that hydrates before the first render. `null` when it is not a usable entry. Never throws.
 */
export function parseCachedFundsEntry(text: string): CachedFundsEntry | null {
  try {
    const entry = entryOf(text);
    if (entry === null) return null;
    return { snapshot: parseFundsSnapshot(entry.raw), savedAt: entry.savedAt, etag: entryEtag(entry) };
  } catch {
    return null;
  }
}

/** The cached snapshot with its ETag, or `null` when there is no usable one. Never throws. */
export async function readCachedFunds(storage: KeyValueStorage): Promise<CachedFundsEntry | null> {
  try {
    const text = await storage.getItem(FUNDS_CACHE_KEY);
    if (text === null) return null;
    return parseCachedFundsEntry(text);
  } catch {
    return null;
  }
}

/**
 * The `fetchedAt` of the cached copy, or `null` when there is no usable one: the same entries
 * {@link readCachedFunds} accepts (the reader rejects a file only for its top level), without
 * reading every fund. Never throws.
 */
async function cachedFetchedAt(storage: KeyValueStorage): Promise<string | null> {
  try {
    const text = await storage.getItem(FUNDS_CACHE_KEY);
    if (text === null) return null;
    const entry = entryOf(text);
    return entry === null ? null : readFundsTopLevel(entry.raw).fetchedAt;
  } catch {
    return null;
  }
}

/** True when `candidate` was fetched before `current`, so it must not replace it. */
export function isOlderFunds(candidate: FundsSnapshot, current: FundsSnapshot): boolean {
  return Date.parse(candidate.fetchedAt) < Date.parse(current.fetchedAt);
}

export type SaveFundsOptions = {
  /**
   * The `fetchedAt` of the snapshot the cache holds, when the caller already knows it (`null`: it
   * holds none), so the 1.7 MB entry is not read and parsed again just to compare. Left out, the
   * cache is read.
   */
  knownFetchedAt?: string | null;
};

/**
 * Saves a freshly fetched snapshot unless the cache already holds a newer one.
 * Returns whether it was saved; a storage failure (e.g. a full localStorage) is `false`, not thrown.
 *
 * `fetched.rawJson` (the body as served) is stored as is when given, instead of serializing
 * `fetched.raw` again; `fetched.etag` is stored with it.
 */
export async function saveFundsIfNotOlder(
  storage: KeyValueStorage,
  fetched: { raw: unknown; snapshot: FundsSnapshot; rawJson?: string; etag?: string | null },
  now: Date = new Date(),
  options: SaveFundsOptions = {},
): Promise<boolean> {
  const current = options.knownFetchedAt === undefined ? await cachedFetchedAt(storage) : options.knownFetchedAt;
  if (current !== null && Date.parse(fetched.snapshot.fetchedAt) < Date.parse(current)) return false;
  try {
    const rawJson: string | undefined = fetched.rawJson ?? JSON.stringify(fetched.raw);
    await storage.setItem(FUNDS_CACHE_KEY, cacheEntryText(now.toISOString(), fetched.etag, rawJson));
    return true;
  } catch {
    return false;
  }
}
