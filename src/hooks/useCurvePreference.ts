/**
 * Which curve a Yield/Price switch shows (the board's, or a contract's history chart's), read from
 * and saved to the app's store under that switch's own key.
 *
 * The rules live in `data/market/curve-preference.ts` (reading never throws, anything unusable reads
 * as the yield curve); this hook only wires them to the store. Where the store is synchronous
 * (`data/sync-store.ts`: the native store on iOS, `localStorage` on the web) the choice is read
 * while the first render is built, so the chart draws the right curve and `loaded` is true on the
 * first frame; elsewhere it is read from AsyncStorage after mounting.
 */

import { useCallback, useEffect, useState } from 'react';

import {
  CURVE_PREFERENCE_KEY,
  DEFAULT_CURVE,
  parsePreferredCurve,
  readPreferredCurve,
  savePreferredCurve,
  type CurveKind,
  type CurvePreferenceKey,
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

type PreferenceState = { key: CurvePreferenceKey; chosen: CurveKind | null; loaded: boolean };

function initialPreference(key: CurvePreferenceKey, readSync: boolean): PreferenceState {
  return readSync
    ? { key, chosen: parsePreferredCurve(getSyncString(key)), loaded: true }
    : { key, chosen: null, loaded: false };
}

export function useCurvePreference(key: CurvePreferenceKey = CURVE_PREFERENCE_KEY): UseCurvePreference {
  // Fixed for the hook's life: whether the stored choice is read synchronously while rendering.
  const [readSync] = useState(isSyncStoreAvailable);
  const [state, setState] = useState<PreferenceState>(() => initialPreference(key, readSync));

  if (state.key !== key) {
    setState(initialPreference(key, readSync));
  }

  useEffect(() => {
    if (readSync) return;
    let mounted = true;
    void readPreferredCurve(syncAsyncStorageAdapter, key).then((stored) => {
      if (!mounted) return;
      // A choice made while the read was pending wins over the stored one.
      setState((current) =>
        current.key !== key ? current : { key, chosen: current.chosen ?? stored, loaded: true },
      );
    });
    return () => {
      mounted = false;
    };
  }, [key, readSync]);

  const select = useCallback(
    (curve: CurveKind) => {
      setState({ key, chosen: curve, loaded: true });
      void savePreferredCurve(syncAsyncStorageAdapter, key, curve);
    },
    [key],
  );

  const active = state.key === key ? state : initialPreference(key, readSync);
  return { curve: active.chosen ?? DEFAULT_CURVE, loaded: active.loaded, select };
}
