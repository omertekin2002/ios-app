/**
 * The funds the user pinned, remembered on the device: an ordered list of fund codes, oldest pin
 * first, each code once.
 *
 * Storage is injected (AsyncStorage in the app, a Map in tests). Reading never throws: a value that
 * is missing, corrupt, unreadable or of the wrong shape counts as no pins. Writing never throws
 * either: a refused write returns `false`, and the app keeps the pin for the rest of the session.
 * Whether a pinned code is still in the current file is decided by `lib/pins.ts`, not here, so a
 * fund that drops out of `funds.json` stays pinned and shows again when it comes back.
 *
 * Pure module: no React Native imports, so `node --test` can run it directly.
 */

import type { KeyValueStorage } from '../market/cache.ts';

/** Versioned, so a later change to the entry's shape can use a new key instead of misreading. */
export const FUND_PINS_KEY = 'vade.funds.pins.v1';

/** What is stored under {@link FUND_PINS_KEY}, as JSON. */
type PinsEntry = {
  /** Fund codes as published, e.g. `AAL`, oldest pin first. */
  codes: string[];
};

/** `codes` without empty or repeated codes, first occurrence kept. Returns a new array. */
function uniqueCodes(codes: readonly string[]): string[] {
  return [...new Set(codes.filter((code) => code !== ''))];
}

/** The pinned codes, oldest first, or none when there is no usable entry. Never throws. */
export async function readPinnedFunds(storage: KeyValueStorage): Promise<string[]> {
  try {
    const text = await storage.getItem(FUND_PINS_KEY);
    if (text === null) return [];
    const entry: unknown = JSON.parse(text);
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return [];
    const codes = (entry as Record<string, unknown>).codes;
    if (!Array.isArray(codes) || !codes.every((code) => typeof code === 'string')) return [];
    return uniqueCodes(codes);
  } catch {
    return [];
  }
}

/**
 * Remembers the pinned codes (duplicates dropped, order kept). Returns whether they were saved;
 * storage failures are reported as `false`, never thrown.
 */
export async function savePinnedFunds(storage: KeyValueStorage, codes: readonly string[]): Promise<boolean> {
  const entry: PinsEntry = { codes: uniqueCodes(codes) };
  try {
    await storage.setItem(FUND_PINS_KEY, JSON.stringify(entry));
    return true;
  } catch {
    return false;
  }
}

/** `codes` with `code` removed if it was pinned, or added last if it was not. Returns a new array. */
export function togglePinnedCode(codes: readonly string[], code: string): string[] {
  if (code === '') return [...codes];
  return codes.includes(code) ? codes.filter((c) => c !== code) : [...codes, code];
}
