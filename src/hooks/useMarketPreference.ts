/**
 * The market the user chose on the board, read from and saved to AsyncStorage.
 *
 * The rules live in `data/market/preference.ts` (reading never throws) and `lib/market-select.ts`
 * (an unknown market falls back to `default_market`); this hook only wires them to AsyncStorage.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useState } from 'react';

import { readPreferredMarket, savePreferredMarket } from '../data/market/preference.ts';

export type UseMarketPreference = {
  /** The remembered market key, or `null` for none; it may name a market the file no longer has. */
  preferredKey: string | null;
  /** The stored preference has been read (whether or not there was one). */
  loaded: boolean;
  /** Shows `key` at once and remembers it for the next launch. */
  select: (key: string) => void;
};

export function useMarketPreference(): UseMarketPreference {
  const [preferredKey, setPreferredKey] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let mounted = true;
    void readPreferredMarket(AsyncStorage).then((stored) => {
      if (!mounted) return;
      // A choice made while the read was pending wins over the stored one.
      setPreferredKey((current) => current ?? stored);
      setLoaded(true);
    });
    return () => {
      mounted = false;
    };
  }, []);

  const select = useCallback((key: string) => {
    setPreferredKey(key);
    void savePreferredMarket(AsyncStorage, key);
  }, []);

  return { preferredKey, loaded, select };
}
