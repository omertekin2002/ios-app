/**
 * The device's text size (Dynamic Type) as the layouts need it.
 *
 * The rules live in `lib/text-scale.ts`; this module only reads `fontScale` and the window width,
 * which update when the text size changes while the app is open, so the screens re-lay out without a
 * relaunch. The web build always reads 1, the default size.
 *
 * `TextScaleProvider`, mounted once near the root, reads the window with one `useWindowDimensions()`
 * for the whole app; `useTextScale()` reads it from context, so the hundreds of rows a list mounts
 * don't each subscribe to the window. Outside the provider `useTextScale()` still works: each caller
 * follows `Dimensions` itself, as `useWindowDimensions()` would.
 *
 * A `.ts` file (the provider uses `createElement`, not JSX) so every `../hooks/useTextScale.ts`
 * import keeps working.
 */

import { createContext, createElement, useContext, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { Dimensions, useWindowDimensions } from 'react-native';

import {
  chartLabelsOf,
  fontScaleOf,
  isAccessibilitySize,
  wholeWordCapOf,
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
  /**
   * The window's width in points, e.g. for a full-width chart's first frame, before its own layout
   * is measured.
   */
  windowWidth: number;
};

/** How many whole-word caps are kept; a list of ~1,000 funds needs about two per fund. */
const WHOLE_WORD_CAP_CACHE_SIZE = 4_096;
const wholeWordCaps = new Map<string, number | undefined>();

/**
 * {@link wholeWordCapOf}, remembered: a list re-renders the same rows at the same size often, and
 * the cap only changes with the text, its size, the text scale or the line width. Evicts the least
 * recently used entry when full.
 */
function cachedWholeWordCap(text: string, fontSize: number, fontScale: number, width: number): number | undefined {
  // At or below the default size no word ever needs a cap (see `wholeWordCapOf`).
  if (fontScale <= 1) return undefined;
  const key = `${fontSize}|${fontScale}|${width}|${text}`;
  if (wholeWordCaps.has(key)) {
    const cap = wholeWordCaps.get(key);
    // Most recently used last.
    wholeWordCaps.delete(key);
    wholeWordCaps.set(key, cap);
    return cap;
  }
  const cap = wholeWordCapOf(text, fontSize, fontScale, width);
  if (wholeWordCaps.size >= WHOLE_WORD_CAP_CACHE_SIZE) {
    const oldest = wholeWordCaps.keys().next();
    if (oldest.done !== true) wholeWordCaps.delete(oldest.value);
  }
  wholeWordCaps.set(key, cap);
  return cap;
}

/** The text scale for a window's `fontScale` (as React Native reports it) and width. */
function textScaleOf(rawFontScale: number, windowWidth: number): TextScale {
  const fontScale = fontScaleOf(rawFontScale);
  return {
    fontScale,
    stacked: isAccessibilitySize(fontScale),
    chartLabels: chartLabelsOf(fontScale),
    wholeWordCap: (text, fontSize, inset = 40) => cachedWholeWordCap(text, fontSize, fontScale, windowWidth - inset),
    windowWidth,
  };
}

const TextScaleContext = createContext<TextScale | null>(null);

/**
 * Reads the window once for every screen under it and gives each `useTextScale()` the result; mount
 * it once, near the root.
 */
export function TextScaleProvider({ children }: { children?: ReactNode }) {
  const { fontScale, width } = useWindowDimensions();
  const value = useMemo(() => textScaleOf(fontScale, width), [fontScale, width]);
  return createElement(TextScaleContext.Provider, { value }, children);
}

// Outside the provider: a store over `Dimensions`, whose snapshot all callers share.

function subscribeToWindow(onChange: () => void): () => void {
  const subscription = Dimensions.addEventListener('change', onChange);
  return () => subscription?.remove();
}

/** The last text scale read from `Dimensions`; the same object until the window changes. */
let windowScale: { rawFontScale: number; windowWidth: number; scale: TextScale } | null = null;

function windowTextScale(): TextScale {
  const { fontScale, width } = Dimensions.get('window');
  if (windowScale === null || windowScale.rawFontScale !== fontScale || windowScale.windowWidth !== width) {
    windowScale = { rawFontScale: fontScale, windowWidth: width, scale: textScaleOf(fontScale, width) };
  }
  return windowScale.scale;
}

const NOOP = (): void => {};

function subscribeToNothing(): () => void {
  return NOOP;
}

function noTextScale(): null {
  return null;
}

/** The text scale of the window: from {@link TextScaleProvider} when mounted under it. */
export function useTextScale(): TextScale {
  const provided = useContext(TextScaleContext);
  // Called on every render, as hooks must be; under the provider it subscribes to nothing.
  const own = useSyncExternalStore<TextScale | null>(
    provided === null ? subscribeToWindow : subscribeToNothing,
    provided === null ? windowTextScale : noTextScale,
    provided === null ? windowTextScale : noTextScale,
  );
  return provided ?? own ?? windowTextScale();
}

/** The window's width in points (see {@link TextScale.windowWidth}). */
export function useWindowWidth(): number {
  return useTextScale().windowWidth;
}
