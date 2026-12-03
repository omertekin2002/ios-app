/**
 * The offline cache: the last good `market.json` exactly as served, plus when it was saved.
 *
 * Storage is injected (AsyncStorage in the app, a Map in tests). Reading never throws: an entry
 * that is missing, corrupt, unreadable or in a schema this app no longer reads counts as no cache,
 * and the next good fetch replaces it.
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

/** What is stored under {@link CACHE_KEY}, as JSON. */
type CacheEntry = {
  /** ISO 8601 time the entry was saved on this device. */
  savedAt: string;
  /** The parsed `market.json` as served. */
  raw: unknown;
};

export type CachedMarket = {
  snapshot: MarketSnapshot;
  savedAt: string;
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The cached snapshot, or `null` when there is no usable one. Never throws. */
export async function readCachedMarket(storage: KeyValueStorage): Promise<CachedMarket | null> {
  try {
    const text = await storage.getItem(CACHE_KEY);
    if (text === null) return null;
    const entry: unknown = JSON.parse(text);
    if (!isObject(entry) || typeof entry.savedAt !== 'string') return null;
    return { snapshot: parseMarketSnapshot(entry.raw), savedAt: entry.savedAt };
  } catch {
    return null;
  }
}

/** True when `candidate` was generated before `current`, so it must not replace it. */
export function isOlderSnapshot(candidate: MarketSnapshot, current: MarketSnapshot): boolean {
  return Date.parse(candidate.generatedAt) < Date.parse(current.generatedAt);
}

/**
 * Saves a freshly fetched snapshot unless the cache already holds a newer one.
 * Returns whether it was saved. Storage failures are reported as `false`, never thrown:
 * the app keeps working, just without an updated cache.
 */
export async function saveMarketIfNotOlder(
  storage: KeyValueStorage,
  fetched: { raw: unknown; snapshot: MarketSnapshot },
  now: Date = new Date(),
): Promise<boolean> {
  const cached = await readCachedMarket(storage);
  if (cached !== null && isOlderSnapshot(fetched.snapshot, cached.snapshot)) return false;
  const entry: CacheEntry = { savedAt: now.toISOString(), raw: fetched.raw };
  try {
    await storage.setItem(CACHE_KEY, JSON.stringify(entry));
    return true;
  } catch {
    return false;
  }
}
