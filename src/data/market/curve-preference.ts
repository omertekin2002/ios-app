/**
 * Which curve a Yield/Price switch shows, as the user last chose it, remembered on the device: the
 * board's chart (the implied annual yield curve or the futures price curve, under
 * {@link CURVE_PREFERENCE_KEY}) and a contract's history chart (its archived annual yield or published
 * last price, under {@link HISTORY_CURVE_PREFERENCE_KEY}). Each switch has its own key, so one never
 * changes the other.
 *
 * Storage is injected (AsyncStorage in the app, a Map in tests). Reading never throws: a value
 * that is missing, corrupt or unreadable reads as {@link DEFAULT_CURVE}.
 *
 * Pure module: no React Native imports, so `node --test` can run it directly.
 */

import type { KeyValueStorage } from './cache.ts';

/**
 * The board's choice. Versioned, so a later change to the entry's shape can use a new key instead of
 * misreading.
 */
export const CURVE_PREFERENCE_KEY = 'vade.board.curve.v1';

/** A contract's history chart's choice (the same for every contract), versioned the same way. */
export const HISTORY_CURVE_PREFERENCE_KEY = 'vade.history.curve.v1';

/** The keys a Yield/Price choice is stored under. */
export type CurvePreferenceKey = typeof CURVE_PREFERENCE_KEY | typeof HISTORY_CURVE_PREFERENCE_KEY;

/** The two views every Yield/Price switch offers. */
export const CURVE_KINDS = ['yield', 'price'] as const;
export type CurveKind = (typeof CURVE_KINDS)[number];

/** What a switch shows on first launch, or when the stored choice can't be read. */
export const DEFAULT_CURVE: CurveKind = 'yield';

/** What is stored under each key, as JSON. */
type PreferenceEntry = { curve: CurveKind };

function isCurveKind(value: unknown): value is CurveKind {
  return CURVE_KINDS.some((kind) => kind === value);
}

/**
 * The stored text read as {@link readPreferredCurve} reads it: the curve, or {@link DEFAULT_CURVE}
 * when it is missing, not JSON, not an object or names no known curve. Never throws.
 */
export function parsePreferredCurve(text: string | null): CurveKind {
  if (text === null) return DEFAULT_CURVE;
  try {
    const entry: unknown = JSON.parse(text);
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return DEFAULT_CURVE;
    const curve = (entry as Record<string, unknown>).curve;
    return isCurveKind(curve) ? curve : DEFAULT_CURVE;
  } catch {
    return DEFAULT_CURVE;
  }
}

/** The curve remembered under `key`, or {@link DEFAULT_CURVE} when there is no usable one. Never throws. */
export async function readPreferredCurve(storage: KeyValueStorage, key: CurvePreferenceKey): Promise<CurveKind> {
  try {
    return parsePreferredCurve(await storage.getItem(key));
  } catch {
    return DEFAULT_CURVE;
  }
}

/**
 * Remembers the chosen curve under `key`. Returns whether it was saved; storage failures are reported
 * as `false`, never thrown: the chart still switches, it just won't reopen on that curve.
 */
export async function savePreferredCurve(
  storage: KeyValueStorage,
  key: CurvePreferenceKey,
  curve: CurveKind,
): Promise<boolean> {
  const entry: PreferenceEntry = { curve };
  try {
    await storage.setItem(key, JSON.stringify(entry));
    return true;
  } catch {
    return false;
  }
}
