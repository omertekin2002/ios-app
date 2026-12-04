/**
 * The funds offline cache: the last good `funds.json` exactly as served, plus when it was saved.
 *
 * Storage is injected (AsyncStorage in the app, a Map in tests). Reading never throws: an entry that
 * is missing, corrupt or rejected by the reader counts as no cache. Writing never throws either: at
 * about 1.7 MB the web build's localStorage may refuse it, and the Funds tab must still work.
 *
 * Pure module: no React Native imports, so `node --test` can run it directly.
 */

import type { KeyValueStorage } from '../market/cache.ts';
import { parseFundsSnapshot, type FundsSnapshot } from './schema.ts';

/** Versioned, so a later change to the entry's shape can use a new key instead of misreading. */
export const FUNDS_CACHE_KEY = 'vade.funds.v1';

export type CachedFunds = {
  snapshot: FundsSnapshot;
  savedAt: string;
};

/** The cached snapshot, or `null` when there is no usable one. Never throws. */
export async function readCachedFunds(storage: KeyValueStorage): Promise<CachedFunds | null> {
  try {
    const text = await storage.getItem(FUNDS_CACHE_KEY);
    if (text === null) return null;
    const entry = JSON.parse(text) as { savedAt?: unknown; raw?: unknown } | null;
    if (typeof entry !== 'object' || entry === null || typeof entry.savedAt !== 'string') return null;
    return { snapshot: parseFundsSnapshot(entry.raw), savedAt: entry.savedAt };
  } catch {
    return null;
  }
}

/** True when `candidate` was fetched before `current`, so it must not replace it. */
export function isOlderFunds(candidate: FundsSnapshot, current: FundsSnapshot): boolean {
  return Date.parse(candidate.fetchedAt) < Date.parse(current.fetchedAt);
}

/**
 * Saves a freshly fetched snapshot unless the cache already holds a newer one.
 * Returns whether it was saved; a storage failure (e.g. a full localStorage) is `false`, not thrown.
 */
export async function saveFundsIfNotOlder(
  storage: KeyValueStorage,
  fetched: { raw: unknown; snapshot: FundsSnapshot },
  now: Date = new Date(),
): Promise<boolean> {
  const cached = await readCachedFunds(storage);
  if (cached !== null && isOlderFunds(fetched.snapshot, cached.snapshot)) return false;
  try {
    await storage.setItem(FUNDS_CACHE_KEY, JSON.stringify({ savedAt: now.toISOString(), raw: fetched.raw }));
    return true;
  } catch {
    return false;
  }
}
