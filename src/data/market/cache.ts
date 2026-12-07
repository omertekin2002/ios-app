/**
 * The offline cache: the last good `market.json` exactly as served, plus when it was saved and the
 * server's ETag for it (when it sent one), so the next refresh can ask "changed since?" instead of
 * downloading the file again.
 *
 * Storage is injected (AsyncStorage in the app, a Map in tests). Reading never throws: an entry
 * that is missing, corrupt, unreadable or in a schema this app no longer reads counts as no cache,
 * and the next good fetch replaces it. An entry saved before ETags were stored reads with no ETag.
 *
 * Pure module: no React Native imports, so `node --test` can run it directly.
 */

import { parseMarketSnapshot, type MarketSnapshot } from './schema.ts';

/** Versioned, so a later change to the entry's shape can use a new key instead of misreading. */
export const CACHE_KEY = 'vade.market.v1';

/** The part of AsyncStorage this module uses. */
export type KeyValueStorage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
};

/*
 * What is stored under {@link CACHE_KEY}: a JSON object with
 * - `savedAt`: ISO 8601 time the entry was saved on this device;
 * - `etag` (only when the server sent one): the server's ETag for that copy;
 * - `raw`: the `market.json` as served.
 * Older entries have no `etag`; readers that predate it ignore it.
 */

export type CachedMarket = {
  snapshot: MarketSnapshot;
  savedAt: string;
  /** The server's ETag for the saved copy; `null` or absent when there is none. */
  etag?: string | null;
};

/** A cache entry as read, with its ETag (`null` when it has none). */
export type CachedMarketEntry = {
  snapshot: MarketSnapshot;
  savedAt: string;
  etag: string | null;
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** An entry's ETag, or `null` when it has none or it is not a non-empty string. */
export function entryEtag(entry: Record<string, unknown>): string | null {
  return typeof entry.etag === 'string' && entry.etag !== '' ? entry.etag : null;
}

/**
 * The text stored for one entry. `rawJson` is the body as served (any valid JSON text), spliced in
 * as is rather than re-serialized from the parsed object (`undefined` leaves `raw` out, as
 * `JSON.stringify` does). `etag` is left out when there is none, so such an entry is exactly what
 * earlier versions wrote.
 */
export function cacheEntryText(savedAt: string, etag: string | null | undefined, rawJson: string | undefined): string {
  const tag = typeof etag === 'string' && etag !== '' ? `,"etag":${JSON.stringify(etag)}` : '';
  const raw = rawJson === undefined ? '' : `,"raw":${rawJson}`;
  return `{"savedAt":${JSON.stringify(savedAt)}${tag}${raw}}`;
}

/**
 * Reads a stored entry's text (what {@link CACHE_KEY} holds) synchronously, e.g. for a store that
 * hydrates before the first render. `null` when it is not a usable entry. Never throws.
 */
export function parseCachedMarketEntry(text: string): CachedMarketEntry | null {
  try {
    const entry: unknown = JSON.parse(text);
    if (!isObject(entry) || typeof entry.savedAt !== 'string') return null;
    return { snapshot: parseMarketSnapshot(entry.raw), savedAt: entry.savedAt, etag: entryEtag(entry) };
  } catch {
    return null;
  }
}

/** The cached snapshot with its ETag, or `null` when there is no usable one. Never throws. */
export async function readCachedMarket(storage: KeyValueStorage): Promise<CachedMarketEntry | null> {
  try {
    const text = await storage.getItem(CACHE_KEY);
    if (text === null) return null;
    return parseCachedMarketEntry(text);
  } catch {
    return null;
  }
}

/** True when `candidate` was generated before `current`, so it must not replace it. */
export function isOlderSnapshot(candidate: MarketSnapshot, current: MarketSnapshot): boolean {
  return Date.parse(candidate.generatedAt) < Date.parse(current.generatedAt);
}

export type SaveMarketOptions = {
  /**
   * The `generatedAt` of the snapshot the cache holds, when the caller already knows it (`null`:
   * it holds none), so the cache is not read and parsed again just to compare. Left out, the cache
   * is read.
   */
  knownGeneratedAt?: string | null;
};

/**
 * Saves a freshly fetched snapshot unless the cache already holds a newer one.
 * Returns whether it was saved. Storage failures are reported as `false`, never thrown:
 * the app keeps working, just without an updated cache.
 *
 * `fetched.rawJson` (the body as served) is stored as is when given, instead of serializing
 * `fetched.raw` again; `fetched.etag` is stored with it.
 */
export async function saveMarketIfNotOlder(
  storage: KeyValueStorage,
  fetched: { raw: unknown; snapshot: MarketSnapshot; rawJson?: string; etag?: string | null },
  now: Date = new Date(),
  options: SaveMarketOptions = {},
): Promise<boolean> {
  const { knownGeneratedAt } = options;
  if (knownGeneratedAt === undefined) {
    const cached = await readCachedMarket(storage);
    if (cached !== null && isOlderSnapshot(fetched.snapshot, cached.snapshot)) return false;
  } else if (knownGeneratedAt !== null && Date.parse(fetched.snapshot.generatedAt) < Date.parse(knownGeneratedAt)) {
    return false;
  }
  try {
    const rawJson: string | undefined = fetched.rawJson ?? JSON.stringify(fetched.raw);
    await storage.setItem(CACHE_KEY, cacheEntryText(now.toISOString(), fetched.etag, rawJson));
    return true;
  } catch {
    return false;
  }
}
