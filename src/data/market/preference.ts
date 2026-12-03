/**
 * The market the user last chose on the board, remembered on the device.
 *
 * Storage is injected (AsyncStorage in the app, a Map in tests). Reading never throws: a value
 * that is missing, corrupt or unreadable counts as no preference. Whether the remembered market
 * is still in the current file is decided by `lib/market-select.ts`, not here.
 *
 * Pure module: no React Native imports, so `node --test` can run it directly.
 */

import type { KeyValueStorage } from './cache.ts';

/** Versioned, so a later change to the entry's shape can use a new key instead of misreading. */
export const MARKET_PREFERENCE_KEY = 'vade.board.market.v1';

/** What is stored under {@link MARKET_PREFERENCE_KEY}, as JSON. */
type PreferenceEntry = {
  /** A market key from `market.json`, e.g. `EURTRY`. */
  market: string;
};

/** The remembered market key, or `null` when there is no usable one. Never throws. */
export async function readPreferredMarket(storage: KeyValueStorage): Promise<string | null> {
  try {
    const text = await storage.getItem(MARKET_PREFERENCE_KEY);
    if (text === null) return null;
    const entry: unknown = JSON.parse(text);
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return null;
    const market = (entry as Record<string, unknown>).market;
    return typeof market === 'string' && market !== '' ? market : null;
  } catch {
    return null;
  }
}

/**
 * Remembers the chosen market. Returns whether it was saved; storage failures are reported as
 * `false`, never thrown: the board still switches, it just won't reopen on that market.
 */
export async function savePreferredMarket(storage: KeyValueStorage, market: string): Promise<boolean> {
  const entry: PreferenceEntry = { market };
  try {
    await storage.setItem(MARKET_PREFERENCE_KEY, JSON.stringify(entry));
    return true;
  } catch {
    return false;
  }
}
