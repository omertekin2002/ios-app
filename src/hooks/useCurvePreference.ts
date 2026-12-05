/**
 * Which curve the board draws (yield or price), read from and saved to AsyncStorage.
 *
 * The rules live in `data/market/curve-preference.ts` (reading never throws, anything unusable reads
 * as the yield curve); this hook only wires them to AsyncStorage.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useState } from 'react';

import {
  DEFAULT_CURVE,
  readPreferredCurve,
  savePreferredCurve,
  type CurveKind,
} from '../data/market/curve-preference.ts';

export type UseCurvePreference = {
  /** The curve to draw. */
  curve: CurveKind;
  /** The stored choice has been read (whether or not there was one). */
  loaded: boolean;
  /** Draws `curve` at once and remembers it for the next launch. */
  select: (curve: CurveKind) => void;
};

export function useCurvePreference(): UseCurvePreference {
  const [chosen, setChosen] = useState<CurveKind | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let mounted = true;
    void readPreferredCurve(AsyncStorage).then((stored) => {
      if (!mounted) return;
      // A choice made while the read was pending wins over the stored one.
      setChosen((current) => current ?? stored);
      setLoaded(true);
    });
    return () => {
      mounted = false;
    };
  }, []);

  const select = useCallback((curve: CurveKind) => {
    setChosen(curve);
    void savePreferredCurve(AsyncStorage, curve);
  }, []);

  return { curve: chosen ?? DEFAULT_CURVE, loaded, select };
}
