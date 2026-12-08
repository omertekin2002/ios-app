/**
 * The pinned funds and futures contracts, read from and saved to the app's store, shared by every screen.
 *
 * `PinsProvider` (funds) and `ContractPinsProvider` (contracts) hold them once, in the root layout, so
 * a star toggled on a detail screen shows in its tab's Pinned section straight after Back;
 * `usePins()` and `useContractPins()` read them. The rules live in `data/funds/pins.ts` and
 * `data/market/contract-pins.ts` (reading never throws, a failed write returns `false`) and in
 * `lib/pins.ts` and `lib/contract-pins.ts` (the Pinned sections' rows); this hook only wires them to
 * the store. Each provider reads only its own small key, never `funds.json` or `market.json`, so
 * mounting them downloads nothing.
 *
 * Where the store is synchronous (`data/sync-store.ts`: the native store on iOS, `localStorage` on
 * the web) the pins are read while the first render that needs them is built, so a Pinned section is
 * there on the first frame; elsewhere they are read from AsyncStorage after mounting.
 *
 * The fund pins are read on first use, not when the provider mounts: launching on the board reads
 * neither their key nor the funds modules. The contract pins, which the board shows, are read at once.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';

import { FUND_PINS_KEY, readPinnedFunds, savePinnedFunds, togglePinnedCode } from '../data/funds/pins.ts';
import type { KeyValueStorage } from '../data/market/cache.ts';
import {
  CONTRACT_PINS_KEY,
  readPinnedContracts,
  samePin,
  savePinnedContracts,
  toggleContractPin,
  type ContractPin,
} from '../data/market/contract-pins.ts';
import { getSyncString, isSyncStoreAvailable, syncAsyncStorageAdapter } from '../data/sync-store';

/** Where pins are read from and saved to. */
type PinsStore<T> = {
  /** The storage key, for the synchronous read. */
  key: string;
  /** The stored text read as `read` reads it, synchronously: none when it is missing or unusable. */
  parse: (text: string | null) => T[];
  read: (storage: KeyValueStorage) => Promise<T[]>;
  save: (storage: KeyValueStorage, pins: readonly T[]) => Promise<boolean>;
  toggle: (pins: readonly T[], pin: T) => T[];
};

/** The `JSON.parse`d stored entry's `field` when the entry is an object, else `undefined`. Never throws. */
function storedField(text: string | null, field: string): unknown {
  if (text === null) return undefined;
  try {
    const entry: unknown = JSON.parse(text);
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return undefined;
    return (entry as Record<string, unknown>)[field];
  } catch {
    return undefined;
  }
}

/** As `readPinnedFunds`: a list of string codes, empty and repeated ones dropped; else none. */
function parsePinnedFunds(text: string | null): string[] {
  const codes = storedField(text, 'codes');
  if (!Array.isArray(codes) || !codes.every((code) => typeof code === 'string')) return [];
  return [...new Set((codes as string[]).filter((code) => code !== ''))];
}

function isContractPin(value: unknown): value is ContractPin {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const { market, symbol } = value as Record<string, unknown>;
  return typeof market === 'string' && typeof symbol === 'string';
}

/**
 * As `readPinnedContracts`: a list of `{ market, symbol }` string pairs, as new objects with no
 * other fields, pairs with an empty part or repeating an earlier pair dropped; else none.
 */
function parsePinnedContracts(text: string | null): ContractPin[] {
  const pins = storedField(text, 'pins');
  if (!Array.isArray(pins) || !pins.every(isContractPin)) return [];
  const unique: ContractPin[] = [];
  for (const { market, symbol } of pins as ContractPin[]) {
    if (market === '' || symbol === '') continue;
    if (unique.some((pin) => samePin(pin, { market, symbol }))) continue;
    unique.push({ market, symbol });
  }
  return unique;
}

/** Made on first use, so `data/funds/pins.ts` is evaluated only then (inline requires). */
function fundPinsStore(): PinsStore<string> {
  return {
    key: FUND_PINS_KEY,
    parse: parsePinnedFunds,
    read: readPinnedFunds,
    save: savePinnedFunds,
    toggle: togglePinnedCode,
  };
}

const CONTRACT_PINS: PinsStore<ContractPin> = {
  key: CONTRACT_PINS_KEY,
  parse: parsePinnedContracts,
  read: readPinnedContracts,
  save: savePinnedContracts,
  toggle: toggleContractPin,
};

/**
 * A pinned list kept in state and saved on every toggle. Toggles made before the stored list has
 * been read are replayed on top of it once it has, so an early tap is never lost or overwritten.
 */
function useStoredPins<T>(store: PinsStore<T>): [readonly T[], (pin: T) => void] {
  const { save, toggle } = store;
  // Read while rendering where the store allows it; `null` when it must be read after mounting.
  const [initial] = useState<readonly T[] | null>(() =>
    isSyncStoreAvailable() ? store.parse(getSyncString(store.key)) : null,
  );
  const [pins, setPins] = useState<readonly T[]>(initial ?? []);
  // The latest pins, so a toggle saves what it shows without a side effect inside a state updater.
  const current = useRef<readonly T[]>(initial ?? []);
  // Toggles made before the stored pins were read; replayed on top of them once they are.
  const pending = useRef<T[] | null>(initial === null ? [] : null);

  useEffect(() => {
    if (pending.current === null) return;
    let mounted = true;
    void store.read(syncAsyncStorageAdapter).then((stored) => {
      if (!mounted) return;
      const early = pending.current ?? [];
      pending.current = null;
      const next = early.reduce<readonly T[]>(toggle, stored);
      current.current = next;
      setPins(next);
      if (early.length > 0) void save(syncAsyncStorageAdapter, next);
    });
    return () => {
      mounted = false;
    };
    // `store` is a module-level constant, so this runs once.
  }, [store, save, toggle]);

  const togglePin = useCallback((pin: T) => {
    const next = toggle(current.current, pin);
    current.current = next;
    setPins(next);
    if (pending.current !== null) {
      pending.current.push(pin);
      return;
    }
    // A refused write keeps the pin for this session; it just won't be there after a relaunch.
    void save(syncAsyncStorageAdapter, next);
  }, [save, toggle]);

  return [pins, togglePin];
}

/**
 * A pinned list read on first use (not when its provider mounts) and saved on every toggle, kept
 * outside React state so each reader subscribes to it. Toggles made before an asynchronous read has
 * finished are replayed on top of the stored list once it has, so an early tap is never lost or
 * overwritten.
 */
type LazyPins<T> = {
  /** The pins; the first call reads them (synchronously where the store allows it). */
  get(): readonly T[];
  subscribe(listener: () => void): () => void;
  toggle(pin: T): void;
};

const NO_PINS: readonly never[] = Object.freeze([]);

function createLazyPins<T>(storeOf: () => PinsStore<T>): LazyPins<T> {
  let store: PinsStore<T> | null = null;
  let pins: readonly T[] | null = null;
  /** Toggles made before the asynchronous read finished; `null` once it has (or when none is needed). */
  let pending: T[] | null = null;
  let reading = false;
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const listener of [...listeners]) listener();
  };

  const storeNow = (): PinsStore<T> => {
    if (store === null) store = storeOf();
    return store;
  };

  const get = (): readonly T[] => {
    if (pins !== null) return pins;
    const { parse, key } = storeNow();
    if (isSyncStoreAvailable()) {
      pins = parse(getSyncString(key));
    } else {
      // Read after mounting (see `startRead`); none until then.
      pins = NO_PINS;
      pending = [];
    }
    return pins;
  };

  const startRead = () => {
    if (pending === null || reading) return;
    reading = true;
    const { read, save, toggle } = storeNow();
    void read(syncAsyncStorageAdapter).then((stored) => {
      const early = pending ?? [];
      pending = null;
      const next = early.reduce<readonly T[]>(toggle, stored);
      pins = next;
      emit();
      if (early.length > 0) void save(syncAsyncStorageAdapter, next);
    });
  };

  return {
    get,
    subscribe(listener) {
      listeners.add(listener);
      get();
      startRead();
      return () => {
        listeners.delete(listener);
      };
    },
    toggle(pin) {
      const { save, toggle } = storeNow();
      const next = toggle(get(), pin);
      pins = next;
      emit();
      if (pending !== null) {
        pending.push(pin);
        startRead();
        return;
      }
      // A refused write keeps the pin for this session; it just won't be there after a relaunch.
      void save(syncAsyncStorageAdapter, next);
    },
  };
}

export type UsePins = {
  /** The pinned fund codes, oldest pin first; some may name funds the current file no longer lists. */
  pinnedCodes: readonly string[];
  isPinned: (code: string) => boolean;
  /** Pins `code`, or unpins it if it is pinned; shown at once and remembered for the next launch. */
  togglePin: (code: string) => void;
};

const PinsContext = createContext<LazyPins<string> | null>(null);

/**
 * Holds the pinned funds once for every screen under it; mount it in the root layout. Mounting it
 * reads nothing: the first {@link usePins} call does.
 */
export function PinsProvider({ children }: { children: ReactNode }) {
  const [pins] = useState(() => createLazyPins(fundPinsStore));
  return <PinsContext.Provider value={pins}>{children}</PinsContext.Provider>;
}

/** The shared pinned funds; the first call reads them. Must be called under {@link PinsProvider}. */
export function usePins(): UsePins {
  const pins = useContext(PinsContext);
  if (pins === null) throw new Error('usePins must be used under <PinsProvider>');
  const pinnedCodes = useSyncExternalStore(pins.subscribe, pins.get, pins.get);
  const isPinned = useCallback((code: string) => pinnedCodes.includes(code), [pinnedCodes]);
  return useMemo(() => ({ pinnedCodes, isPinned, togglePin: pins.toggle }), [pinnedCodes, isPinned, pins]);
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
  const [pinnedContracts, toggle] = useStoredPins(CONTRACT_PINS);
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
