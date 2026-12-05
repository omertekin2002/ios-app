/**
 * The device's text size (Dynamic Type) as the layouts need it.
 *
 * The rules live in `lib/text-scale.ts`; this hook only reads `fontScale` from
 * `useWindowDimensions()`, which updates when the text size changes while the app is open, so the
 * screens re-lay out without a relaunch. The web build always reads 1, the default size.
 */

import { useMemo } from 'react';
import { useWindowDimensions } from 'react-native';

import { chartLabelsOf, fontScaleOf, isAccessibilitySize, type ChartLabels } from '../lib/text-scale.ts';

export type TextScale = {
  /** React Native's `fontScale`: 1 at the default size, about 3.1 at the largest (AX5). */
  fontScale: number;
  /** At the accessibility sizes, rows put their value under their label. */
  stacked: boolean;
  /** The charts' SVG labels at this text size. */
  chartLabels: ChartLabels;
  /** The window's width, for text that must know how much room a line has. */
  windowWidth: number;
};

export function useTextScale(): TextScale {
  const { fontScale: rawFontScale, width: windowWidth } = useWindowDimensions();
  const fontScale = fontScaleOf(rawFontScale);
  return useMemo(
    () => ({
      fontScale,
      stacked: isAccessibilitySize(fontScale),
      chartLabels: chartLabelsOf(fontScale),
      windowWidth,
    }),
    [fontScale, windowWidth],
  );
}
