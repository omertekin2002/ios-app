/**
 * The pinned funds and futures contracts, read from and saved to AsyncStorage, shared by every screen.
 *
 * `PinsProvider` (funds) and `ContractPinsProvider` (contracts) hold them once, in the root layout, so
 * a star toggled on a detail screen shows in its tab's Pinned section straight after Back;
 * `usePins()` and `useContractPins()` read them. The rules live in `data/funds/pins.ts` and
 * `data/market/contract-pins.ts` (reading never throws, a failed write returns `false`) and in
 * `lib/pins.ts` and `lib/contract-pins.ts` (the Pinned sections' rows); this hook only wires them to
 * AsyncStorage. Each provider reads only its own small key, never `funds.json` or `market.json`, so
 * mounting them downloads nothing.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { readPinnedFunds, savePinnedFunds, togglePinnedCode } from '../data/funds/pins.ts';
import type { KeyValueStorage } from '../data/market/cache.ts';
import {
  readPinnedContracts,
  samePin,
  savePinnedContracts,
  toggleContractPin,
  type ContractPin,
} from '../data/market/contract-pins.ts';

/**
 * A pinned list kept in state and saved on every toggle. Toggles made before the stored list has
 * been read are replayed on top of it once it has, so an early tap is never lost or overwritten.
 */
function useStoredPins<T>(
  read: (storage: KeyValueStorage) => Promise<T[]>,
  save: (storage: KeyValueStorage, pins: readonly T[]) => Promise<boolean>,
  toggle: (pins: readonly T[], pin: T) => T[],
): [readonly T[], (pin: T) => void] {
  const [pins, setPins] = useState<readonly T[]>([]);
  // The latest pins, so a toggle saves what it shows without a side effect inside a state updater.
  const current = useRef<readonly T[]>([]);
  // Toggles made before the stored pins were read; replayed on top of them once they are.
  const pending = useRef<T[] | null>([]);

  useEffect(() => {
    let mounted = true;
    void read(AsyncStorage).then((stored) => {
      if (!mounted) return;
      const early = pending.current ?? [];
      pending.current = null;
      const next = early.reduce<readonly T[]>(toggle, stored);
      current.current = next;
      setPins(next);
      if (early.length > 0) void save(AsyncStorage, next);
    });
    return () => {
      mounted = false;
    };
    // `read`, `save` and `toggle` are module-level functions, so this runs once.
  }, [read, save, toggle]);

  const togglePin = useCallback((pin: T) => {
    const next = toggle(current.current, pin);
    current.current = next;
    setPins(next);
    if (pending.current !== null) {
      pending.current.push(pin);
      return;
    }
    // A refused write keeps the pin for this session; it just won't be there after a relaunch.
    void save(AsyncStorage, next);
  }, [save, toggle]);

  return [pins, togglePin];
}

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
  const [pinnedCodes, togglePin] = useStoredPins(readPinnedFunds, savePinnedFunds, togglePinnedCode);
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

export type UseContractPins = {
  /**
   * The pinned contracts of every market, oldest pin first; some may name contracts the current
   * file no longer lists.
   */
  pinnedContracts: readonly ContractPin[];
  isPinned: (market: string, symbol: string) => boolean;
  /** Pins the contract, or unpins it if it is pinned; shown at once and remembered for the next launch. */
  togglePin: (market: string, symbol: string) => void;
};

const ContractPinsContext = createContext<UseContractPins | null>(null);

/** Holds the pinned contracts once for every screen under it; mount it in the root layout. */
export function ContractPinsProvider({ children }: { children: ReactNode }) {
  const [pinnedContracts, toggle] = useStoredPins(readPinnedContracts, savePinnedContracts, toggleContractPin);
  const isPinned = useCallback(
    (market: string, symbol: string) => pinnedContracts.some((pin) => samePin(pin, { market, symbol })),
    [pinnedContracts],
  );
  const togglePin = useCallback((market: string, symbol: string) => toggle({ market, symbol }), [toggle]);
  const value = useMemo(() => ({ pinnedContracts, isPinned, togglePin }), [pinnedContracts, isPinned, togglePin]);
  return <ContractPinsContext.Provider value={value}>{children}</ContractPinsContext.Provider>;
}

/** The shared pinned contracts. Must be called under {@link ContractPinsProvider}. */
export function useContractPins(): UseContractPins {
  const pins = useContext(ContractPinsContext);
  if (pins === null) throw new Error('useContractPins must be used under <ContractPinsProvider>');
  return pins;
}
