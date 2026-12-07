/**
 * Types for the `VadeNative` module and its views, shared by the native entry (`index.ts`) and the
 * web stub (`index.web.ts`).
 *
 * Type-only module: importing it never loads React Native, so `node --test` can import it.
 */

import type { ComponentType } from 'react';
import type { ColorValue, NativeSyntheticEvent, ViewProps } from 'react-native';

// MARK: - Downloads

/** A conditional GET's result. `etag` is `null` when the server sent none. */
export type FetchResult =
  | { kind: 'ok'; body: string; etag: string | null }
  /** HTTP 304: the copy saved with this ETag is current. */
  | { kind: 'not-modified'; etag: string | null }
  | { kind: 'http-error'; status: number }
  /** No complete response within `timeoutMs` (the whole response, as the app's `fetchJson`). */
  | { kind: 'timeout' }
  | { kind: 'network-error'; message: string };

/**
 * `consumeEarlyMarketFetch`'s result: `source` is `early` for the download the app started at launch
 * (before JavaScript ran), `fresh` for a new one. A `not-modified` result means the saved market
 * feed (`getMarketCacheSync()`) is current: both downloads send that cache's ETag.
 */
export type ConsumedFetchResult = FetchResult & { source: 'early' | 'fresh' };

/** `fetchAndIndexFunds`'s result. */
export type FundsIndexResult =
  /**
   * `indexJson` is a {@link FundsIndexJson}. `saved` says whether it replaced the saved index (it
   * doesn't when `currentFetchedAt`, or the saved index's `fetchedAt`, is newer).
   */
  | {
      kind: 'ok';
      indexed: true;
      indexJson: string;
      savedAt: string;
      fetchedAt: string;
      etag: string | null;
      saved: boolean;
    }
  /**
   * The top level is not `{ fetchedAt, funds }` (or `fetchedAt` is not an ISO 8601 time):
   * `indexJson` is the body exactly as served, so `parseFundsSnapshot` throws its own
   * `InvalidFundsDataError` for it. Nothing is saved.
   */
  | {
      kind: 'ok';
      indexed: false;
      indexJson: string;
      savedAt: null;
      fetchedAt: null;
      etag: string | null;
      saved: false;
    }
  /** HTTP 304: the saved index (`getCachedFundsIndexSync()`) is current. */
  | { kind: 'not-modified'; etag: string | null }
  /** The body is not JSON. */
  | { kind: 'invalid-json' }
  | { kind: 'http-error'; status: number }
  | { kind: 'timeout' }
  | { kind: 'network-error'; message: string };

// MARK: - Caches

/** The saved market feed: the body exactly as served. */
export type CachedMarket = {
  rawJson: string;
  /** ISO 8601 time it was saved on this device. */
  savedAt: string | null;
  etag: string | null;
};

/** The saved funds index. */
export type CachedFundsIndex = {
  /** A {@link FundsIndexJson}. */
  indexJson: string;
  savedAt: string | null;
  fetchedAt: string | null;
  etag: string | null;
};

/** A fund's latest price as `latestPriceOf` reads it. */
export type IndexedLatestPrice = { price: number; date: string };

/**
 * The funds index: `funds.json` with every fund's `prices` taken out and its `latestPrice` added
 * (`null` when `latestPriceOf` would give `null`). Every other field, and every entry that is not
 * an object, is kept as served, so the app's reader skips and counts the same entries. `priceDates`
 * is there only when `funds.json` had a list. A fund's prices come from `getFundPricesSync(code)`.
 */
export type FundsIndexJson = {
  fetchedAt: string;
  priceDates?: unknown[];
  funds: unknown[];
};

/** One object entry of {@link FundsIndexJson.funds}. */
export type FundsIndexEntry = Record<string, unknown> & { latestPrice: IndexedLatestPrice | null };

/**
 * Launch milestones in milliseconds since 1970 (compare with `Date.now()`); a milestone that hasn't
 * happened is missing.
 */
export type BootTimings = {
  /** When the kernel started the process. */
  processStartMs?: number;
  /** When the `AppDelegate` was created (the start of `main`). */
  appDelegateInitMs?: number;
  /** When UIKit called `application(_:willFinishLaunchingWithOptions:)`. */
  willFinishLaunchingMs?: number;
  didFinishLaunchingMs?: number;
  /** Reading the store's startup state on the main thread: a few hundred microseconds. */
  warmBootStartMs?: number;
  warmBootEndMs?: number;
  /**
   * The launch download of the market feed: registered on the main thread and handed to a
   * background queue (`earlyFetchStartMs`), its request sent once that queue has created the
   * `URLSession` (`earlyFetchRequestMs`), and its result in (`earlyFetchEndMs`).
   */
  earlyFetchStartMs?: number;
  earlyFetchRequestMs?: number;
  earlyFetchEndMs?: number;
  nowMs: number;
};

// MARK: - Locale

/**
 * The region settings' number separators (iOS `Locale.current`): the values expo-localization's
 * `getLocales()` gives as `decimalSeparator` and `digitGroupingSeparator`. A separator the device
 * doesn't give (or gives as an empty string) is missing; pass the pair to `separatorsFromLocales`
 * as `[{ decimalSeparator: decimal, digitGroupingSeparator: group }]`, which checks both and falls
 * back to `.` and `,`.
 */
export type LocaleSeparators = { decimal?: string; group?: string };

// MARK: - Module

export interface VadeNativeModule {
  /** The market feed's URL, the one the launch download fetches. */
  readonly marketURL: string;

  /** A saved string. Reads memory (filled at launch), so it costs no disk time. */
  getStringSync(key: string): string | null;
  /** Saves a string: in memory at once, on disk in the background. */
  setStringSync(key: string, value: string): void;
  removeSync(key: string): void;
  /** Waits until everything saved so far is on disk. */
  flushSync(): void;

  getMarketCacheSync(): CachedMarket | null;
  /** Saves the market feed's body as served. Always `true`; the disk write happens in the background. */
  saveMarketCacheSync(rawJson: string, savedAt: string, etag: string | null): boolean;

  getCachedFundsIndexSync(): CachedFundsIndex | null;
  /**
   * A fund's daily prices from the saved index, one per entry of `priceDates` (oldest first), `null`
   * for a missing price. `null` when the fund has no usable series (as `priceHistoryOf` would give
   * no points) or nothing is saved.
   */
  getFundPricesSync(code: string): (number | null)[] | null;

  getBootTimingsSync(): BootTimings;
  logPerf(message: string): void;

  /** The region settings' decimal and grouping separators (see {@link LocaleSeparators}). */
  getLocaleSeparatorsSync(): LocaleSeparators;

  /** A GET with `If-None-Match: etag` when `etag` is given, resolved off the JavaScript thread. Never rejects. */
  fetchConditional(url: string, etag: string | null, timeoutMs: number): Promise<FetchResult>;
  /** The launch download's result the first time (see {@link ConsumedFetchResult}). Never rejects. */
  consumeEarlyMarketFetch(url: string, timeoutMs: number): Promise<ConsumedFetchResult>;
  /** Downloads and indexes `funds.json` off the JavaScript thread (see {@link FundsIndexResult}). Never rejects. */
  fetchAndIndexFunds(
    url: string,
    etag: string | null,
    currentFetchedAt: string | null,
    timeoutMs: number,
  ): Promise<FundsIndexResult>;
}

/** The part of AsyncStorage the app's caches use, served by the native store. */
export type NativeKeyValueStorage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
};

// MARK: - Chart view

/** A point in the chart's own coordinates (points from its top-left corner). */
export type ChartXY = { x: number; y: number };

/** A point a touch or a VoiceOver step can select; `key` is what `onSelectKey` reports. */
export type ChartTouchPoint = { key: string; x: number; y: number };

/** A horizontal grid line across the plot, with an optional value label left of the plot. */
export type ChartGridLine = { y: number; label?: string | null };

/** A value label left of the plot, centred on `y`, without a line. */
export type ChartYLabel = { y: number; text: string };

/** An x-axis label; `y` is its baseline (default: 6 pt above the chart's bottom edge). */
export type ChartXLabel = { x: number; text: string; align: 'start' | 'middle' | 'end'; y?: number };

/** A dashed reference line across the plot (the price curve's spot), labelled at its right end. */
export type ChartSpotLine = { y: number; label: string; labelAbove?: boolean };

export type ChartSelectKeyEvent = NativeSyntheticEvent<{ key: string | null }>;
export type ChartStepEvent = NativeSyntheticEvent<{ direction: 1 | -1 }>;

/**
 * The native chart. Every coordinate is in the view's own points, laid out by JavaScript. Colours
 * are drawn as given, so pass any opacity in the colour (e.g. `rgba(…, 0.35)` for the guide).
 */
export type VadeChartViewProps = ViewProps & {
  chartWidth: number;
  chartHeight: number;
  plotLeft: number;
  plotRight: number;
  plotTop: number;
  plotBottom: number;
  /** The curve: one polyline per run of points (a gap between runs is a missing value). */
  segments: ChartXY[][];
  /** A dot per contract on the board's curves; none on a fund's chart. */
  dots?: ChartXY[];
  /** In x order. A touch picks the nearest by x, as `nearestPointAt`. */
  touchPoints: ChartTouchPoint[];
  gridLines?: ChartGridLine[];
  yLabels?: ChartYLabel[];
  xLabels?: ChartXLabel[];
  spotLine?: ChartSpotLine | null;
  /** The selected point's key; the guide line and the larger dot are drawn on it. */
  selectedKey: string | null;
  lineColor?: ColorValue;
  gridColor?: ColorValue;
  labelColor?: ColorValue;
  spotColor?: ColorValue;
  guideColor?: ColorValue;
  /** The ring around the selected dot (the screen's background). */
  dotStrokeColor?: ColorValue;
  /** Default 11. */
  labelFontSize?: number;
  /** Default 2. */
  lineWidth?: number;
  /** Default 3. */
  dotRadius?: number;
  /** Default 6. */
  selectedDotRadius?: number;
  /** VoiceOver's label: the chart's one-sentence summary. */
  a11yLabel: string;
  /** VoiceOver's hint, read only when `adjustable`. */
  a11yHint?: string;
  /** VoiceOver's value: the selected point's read-out. */
  a11yValue?: string | null;
  /** An adjustable element (swipe up or down to step) when true, an image when false. */
  adjustable: boolean;
  /** The view's accessibility identifier, for tests. */
  chartTestID?: string;
  /**
   * A tap or scrub picked a point: `key`, or `null` when a tap on the selected point cleared it.
   * Sent only when the picked point changes; the view has already drawn it.
   */
  onSelectKey?: (event: ChartSelectKeyEvent) => void;
  /** VoiceOver stepped: `1` for increment (swipe up, next point), `-1` for decrement. */
  onStep?: (event: ChartStepEvent) => void;
};

// MARK: - Symbol view

/** An SF Symbol, e.g. `chart.xyaxis.line`. Give it a size with `style`. */
export type VadeSymbolViewProps = ViewProps & {
  name: string;
  /** Point size; default 24. */
  size?: number;
  weight?: 'ultraLight' | 'thin' | 'light' | 'regular' | 'medium' | 'semibold' | 'bold' | 'heavy' | 'black';
  color?: ColorValue;
};

export type VadeChartViewComponent = ComponentType<VadeChartViewProps>;
export type VadeSymbolViewComponent = ComponentType<VadeSymbolViewProps>;
