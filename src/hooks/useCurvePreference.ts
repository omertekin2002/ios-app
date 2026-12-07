/**
 * Which curve the board draws (yield or price), read from and saved to the app's store.
 *
 * The rules live in `data/market/curve-preference.ts` (reading never throws, anything unusable reads
 * as the yield curve); this hook only wires them to the store. Where the store is synchronous
 * (`data/sync-store.ts`: the native store on iOS, `localStorage` on the web) the choice is read
 * while the first render is built, so the board draws the right curve and `loaded` is true on the
 * first frame; elsewhere it is read from AsyncStorage after mounting.
 */

import { useCallback, useEffect, useState } from 'react';

import {
  CURVE_KINDS,
  CURVE_PREFERENCE_KEY,
  DEFAULT_CURVE,
  readPreferredCurve,
  savePreferredCurve,
  type CurveKind,
} from '../data/market/curve-preference.ts';
import { getSyncString, isSyncStoreAvailable, syncAsyncStorageAdapter } from '../data/sync-store';

export type UseCurvePreference = {
  /** The curve to draw. */
  curve: CurveKind;
  /** The stored choice has been read (whether or not there was one). */
  loaded: boolean;
  /** Draws `curve` at once and remembers it for the next launch. */
  select: (curve: CurveKind) => void;
};

/**
 * The stored text read as `readPreferredCurve` reads it: the curve, or {@link DEFAULT_CURVE} when it
 * is missing, not JSON, not an object or names no known curve.
 */
function preferredCurveOf(text: string | null): CurveKind {
  if (text === null) return DEFAULT_CURVE;
  try {
    const entry: unknown = JSON.parse(text);
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return DEFAULT_CURVE;
    const curve = (entry as Record<string, unknown>).curve;
    return CURVE_KINDS.find((kind) => kind === curve) ?? DEFAULT_CURVE;
  } catch {
    return DEFAULT_CURVE;
  }
}

export function useCurvePreference(): UseCurvePreference {
  // Fixed for the hook's life: whether the stored choice was read while rendering.
  const [readSync] = useState(isSyncStoreAvailable);
  const [chosen, setChosen] = useState<CurveKind | null>(() =>
    readSync ? preferredCurveOf(getSyncString(CURVE_PREFERENCE_KEY)) : null,
  );
  const [loaded, setLoaded] = useState(readSync);

  useEffect(() => {
    if (readSync) return;
    let mounted = true;
    void readPreferredCurve(syncAsyncStorageAdapter).then((stored) => {
      if (!mounted) return;
      // A choice made while the read was pending wins over the stored one.
      setChosen((current) => current ?? stored);
      setLoaded(true);
    });
    return () => {
      mounted = false;
    };
  }, [readSync]);

  const select = useCallback((curve: CurveKind) => {
    setChosen(curve);
    void savePreferredCurve(syncAsyncStorageAdapter, curve);
  }, []);

  return { curve: chosen ?? DEFAULT_CURVE, loaded, select };
}
