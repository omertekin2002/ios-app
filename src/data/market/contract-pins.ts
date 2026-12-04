/**
 * The futures contracts the user pinned, remembered on the device: an ordered list of
 * `{ market, symbol }` pairs, oldest pin first, each pair once.
 *
 * A pin names a market key and the contract's published `symbol` (e.g. `USDTRY` + `USDTRYZ2026`),
 * never an index or a label, so it still points at the same contract after the file changes.
 *
 * Storage is injected (AsyncStorage in the app, a Map in tests). Reading never throws: a value that
 * is missing, corrupt, unreadable or of the wrong shape counts as no pins. Writing never throws
 * either: a refused write returns `false`, and the app keeps the pin for the rest of the session.
 * Whether a pinned contract is still in the current file is decided by `lib/contract-pins.ts`, not
 * here, so a contract that drops out of `market.json` stays pinned and shows again when it comes back.
 *
 * Pure module: no React Native imports, so `node --test` can run it directly.
 */

import type { KeyValueStorage } from './cache.ts';

/** Versioned, so a later change to the entry's shape can use a new key instead of misreading. */
export const CONTRACT_PINS_KEY = 'vade.contracts.pins.v1';

/** One pinned contract. */
export type ContractPin = {
  /** A market key from `market.json`, e.g. `USDTRY`. */
  market: string;
  /** The contract's published symbol, e.g. `USDTRYZ2026`. */
  symbol: string;
};

/** What is stored under {@link CONTRACT_PINS_KEY}, as JSON. */
type PinsEntry = {
  /** Oldest pin first. */
  pins: ContractPin[];
};

/** Whether `a` and `b` name the same contract. */
export function samePin(a: ContractPin, b: ContractPin): boolean {
  return a.market === b.market && a.symbol === b.symbol;
}

/**
 * `pins` without pairs that have an empty market or symbol, or that repeat an earlier pair; first
 * occurrence kept. Returns new `{ market, symbol }` objects with no other fields.
 */
function uniquePins(pins: readonly ContractPin[]): ContractPin[] {
  const unique: ContractPin[] = [];
  for (const { market, symbol } of pins) {
    if (market === '' || symbol === '') continue;
    if (unique.some((pin) => pin.market === market && pin.symbol === symbol)) continue;
    unique.push({ market, symbol });
  }
  return unique;
}

function isPin(value: unknown): value is ContractPin {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const { market, symbol } = value as Record<string, unknown>;
  return typeof market === 'string' && typeof symbol === 'string';
}

/** The pinned contracts, oldest first, or none when there is no usable entry. Never throws. */
export async function readPinnedContracts(storage: KeyValueStorage): Promise<ContractPin[]> {
  try {
    const text = await storage.getItem(CONTRACT_PINS_KEY);
    if (text === null) return [];
    const entry: unknown = JSON.parse(text);
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return [];
    const pins = (entry as Record<string, unknown>).pins;
    if (!Array.isArray(pins) || !pins.every(isPin)) return [];
    return uniquePins(pins);
  } catch {
    return [];
  }
}

/**
 * Remembers the pinned contracts (duplicates dropped, order kept). Returns whether they were saved;
 * storage failures are reported as `false`, never thrown.
 */
export async function savePinnedContracts(storage: KeyValueStorage, pins: readonly ContractPin[]): Promise<boolean> {
  const entry: PinsEntry = { pins: uniquePins(pins) };
  try {
    await storage.setItem(CONTRACT_PINS_KEY, JSON.stringify(entry));
    return true;
  } catch {
    return false;
  }
}

/** `pins` with `pin` removed if it was pinned, or added last if it was not. Returns a new array. */
export function toggleContractPin(pins: readonly ContractPin[], pin: ContractPin): ContractPin[] {
  if (pin.market === '' || pin.symbol === '') return [...pins];
  return pins.some((p) => samePin(p, pin))
    ? pins.filter((p) => !samePin(p, pin))
    : [...pins, { market: pin.market, symbol: pin.symbol }];
}
