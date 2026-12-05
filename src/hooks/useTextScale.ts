/**
 * The device's text size (Dynamic Type) as the layouts need it.
 *
 * The rules live in `lib/text-scale.ts`; this hook only reads `fontScale` from
 * `useWindowDimensions()`, which updates when the text size changes while the app is open, so the
 * screens re-lay out without a relaunch. The web build always reads 1, the default size.
 */

import { useCallback, useMemo } from 'react';
import { useWindowDimensions } from 'react-native';

import {
  chartLabelsOf,
  fontScaleOf,
  isAccessibilitySize,
  wholeWordScale,
  type ChartLabels,
} from '../lib/text-scale.ts';

export type TextScale = {
  /** React Native's `fontScale`: 1 at the default size, about 3.1 at the largest (AX5). */
  fontScale: number;
  /** At the accessibility sizes, rows put their value under their label. */
  stacked: boolean;
  /** The charts' SVG labels at this text size. */
  chartLabels: ChartLabels;
  /**
   * A `maxFontSizeMultiplier` for `text` drawn at `fontSize` across the window less `inset` points
   * (both side margins, 40 by default), so its longest word (a long fund name word, a date) stays
   * whole on a line instead of breaking mid-word; `undefined` when it already fits at this size.
   */
  wholeWordCap: (text: string, fontSize: number, inset?: number) => number | undefined;
};

export function useTextScale(): TextScale {
  const { fontScale: rawFontScale, width: windowWidth } = useWindowDimensions();
  const fontScale = fontScaleOf(rawFontScale);
  const wholeWordCap = useCallback(
    (text: string, fontSize: number, inset = 40) => {
      const scale = wholeWordScale(text, fontSize, fontScale, windowWidth - inset);
      return scale < fontScale ? scale : undefined;
    },
    [fontScale, windowWidth],
  );
  return useMemo(
    () => ({
      fontScale,
      stacked: isAccessibilitySize(fontScale),
      chartLabels: chartLabelsOf(fontScale),
      wholeWordCap,
    }),
    [fontScale, wholeWordCap],
  );
}
