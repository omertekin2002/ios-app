/**
 * The market the user chose on the board, read from and saved to the app's store.
 *
 * The rules live in `data/market/preference.ts` (reading never throws) and `lib/market-select.ts`
 * (an unknown market falls back to `default_market`); this hook only wires them to the store. Where
 * the store is synchronous (`data/sync-store.ts`: the native store on iOS, `localStorage` on the
 * web) the choice is read while the first render is built, so `loaded` is already true on the first
 * frame; elsewhere it is read from AsyncStorage after mounting.
 */

import { useCallback, useEffect, useState } from 'react';

import { MARKET_PREFERENCE_KEY, readPreferredMarket, savePreferredMarket } from '../data/market/preference.ts';
import { getSyncString, isSyncStoreAvailable, syncAsyncStorageAdapter } from '../data/sync-store';

export type UseMarketPreference = {
  /** The remembered market key, or `null` for none; it may name a market the file no longer has. */
  preferredKey: string | null;
  /** The stored preference has been read (whether or not there was one). */
  loaded: boolean;
  /** Shows `key` at once and remembers it for the next launch. */
  select: (key: string) => void;
};

/**
 * The stored text read as `readPreferredMarket` reads it: the market key, or `null` when it is
 * missing, not JSON, not an object or has no non-empty string `market`.
 */
function preferredMarketOf(text: string | null): string | null {
  if (text === null) return null;
  try {
    const entry: unknown = JSON.parse(text);
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return null;
    const market = (entry as Record<string, unknown>).market;
    return typeof market === 'string' && market !== '' ? market : null;
  } catch {
    return null;
  }
}

export function useMarketPreference(): UseMarketPreference {
  // Fixed for the hook's life: whether the stored choice was read while rendering.
  const [readSync] = useState(isSyncStoreAvailable);
  const [preferredKey, setPreferredKey] = useState<string | null>(() =>
    readSync ? preferredMarketOf(getSyncString(MARKET_PREFERENCE_KEY)) : null,
  );
  const [loaded, setLoaded] = useState(readSync);

  useEffect(() => {
    if (readSync) return;
    let mounted = true;
    void readPreferredMarket(syncAsyncStorageAdapter).then((stored) => {
      if (!mounted) return;
      // A choice made while the read was pending wins over the stored one.
      setPreferredKey((current) => current ?? stored);
      setLoaded(true);
    });
    return () => {
      mounted = false;
    };
  }, [readSync]);

  const select = useCallback((key: string) => {
    setPreferredKey(key);
    void savePreferredMarket(syncAsyncStorageAdapter, key);
  }, []);

  return { preferredKey, loaded, select };
}
