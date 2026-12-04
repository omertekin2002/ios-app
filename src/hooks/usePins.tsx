/**
 * The pinned funds, read from and saved to AsyncStorage, shared by every screen.
 *
 * `PinsProvider` holds them once, in the root layout, so a star toggled on the fund detail screen
 * shows in the Funds tab's Pinned section straight after Back; `usePins()` reads them. The rules live
 * in `data/funds/pins.ts` (reading never throws, a failed write returns `false`) and `lib/pins.ts`
 * (the Pinned section's rows); this hook only wires them to AsyncStorage. It reads only its own small
 * key, never `funds.json`, so mounting it downloads nothing.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { readPinnedFunds, savePinnedFunds, togglePinnedCode } from '../data/funds/pins.ts';

export type UsePins = {
  /** The pinned fund codes, oldest pin first; some may name funds the current file no longer lists. */
  pinnedCodes: readonly string[];
  isPinned: (code: string) => boolean;
  /** Pins `code`, or unpins it if it is pinned; shown at once and remembered for the next launch. */
  togglePin: (code: string) => void;
};

const PinsContext = createContext<UsePins | null>(null);

/** Holds the pinned funds once for every screen under it; mount it in the root layout. */
export function PinsProvider({ children }: { children: ReactNode }) {
  const [pinnedCodes, setPinnedCodes] = useState<readonly string[]>([]);
  // The latest pins, so a toggle saves what it shows without a side effect inside a state updater.
  const current = useRef<readonly string[]>([]);
  // Toggles made before the stored pins were read; replayed on top of them once they are.
  const pending = useRef<string[] | null>([]);

  useEffect(() => {
    let mounted = true;
    void readPinnedFunds(AsyncStorage).then((stored) => {
      if (!mounted) return;
      const early = pending.current ?? [];
      pending.current = null;
      const next = early.reduce<readonly string[]>(togglePinnedCode, stored);
      current.current = next;
      setPinnedCodes(next);
      if (early.length > 0) void savePinnedFunds(AsyncStorage, next);
    });
    return () => {
      mounted = false;
    };
  }, []);

  const togglePin = useCallback((code: string) => {
    const next = togglePinnedCode(current.current, code);
    current.current = next;
    setPinnedCodes(next);
    if (pending.current !== null) {
      pending.current.push(code);
      return;
    }
    // A refused write keeps the pin for this session; it just won't be there after a relaunch.
    void savePinnedFunds(AsyncStorage, next);
  }, []);

  const isPinned = useCallback((code: string) => pinnedCodes.includes(code), [pinnedCodes]);

  const value = useMemo(() => ({ pinnedCodes, isPinned, togglePin }), [pinnedCodes, isPinned, togglePin]);
  return <PinsContext.Provider value={value}>{children}</PinsContext.Provider>;
}

/** The shared pinned funds. Must be called under {@link PinsProvider}. */
export function usePins(): UsePins {
  const pins = useContext(PinsContext);
  if (pins === null) throw new Error('usePins must be used under <PinsProvider>');
  return pins;
}
