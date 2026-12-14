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

/** The JSON funds index's result (before the native archive); kept for older callers. */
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

// MARK: - Market (parsed natively)

/** Safe-area insets in points. */
export type EdgeInsets = { top: number; right: number; bottom: number; left: number };

/** One futures contract, as `parseMarketSnapshot` gives it. */
export type NativeMarketContract = {
  symbol: string;
  label: string;
  maturityDate: string;
  daysToMaturity: number;
  last: number | null;
  bid: number | null;
  ask: number | null;
  changePercent: number | null;
  premiumPercent: number | null;
  annualizedYieldPercent: number | null;
  updatedAt: string | null;
  status: string;
  annualizedPremiumPercent: number | null;
  dailyYieldPercent: number | null;
  monthlyYieldPercent: number | null;
  source: string | null;
  open: number | null;
  high: number | null;
  low: number | null;
  volume: number | null;
};

export type NativeMarketSpot = {
  last: number;
  changePercent: number | null;
  updatedAt: string | null;
};

/** One past window of the spot's published pace, as `parseMarketSnapshot` gives it. */
export type NativeMarketSpotPaceWindow = {
  lookbackDays: number;
  startDate: string;
  startSpot: number;
  endDate: string;
  endSpot: number;
  annualizedPercent: number;
};

/** A market's published spot pace (`spot_trend`), as `parseMarketSnapshot` gives it. */
export type NativeMarketSpotTrend = NativeMarketSpotPaceWindow & {
  selection: string | null;
  source: string | null;
  windows: NativeMarketSpotPaceWindow[];
};

export type NativeMarket = {
  key: string;
  pair: string;
  priceDigits: number;
  spot: NativeMarketSpot;
  spotTrend: NativeMarketSpotTrend | null;
  contracts: NativeMarketContract[];
};

/**
 * The market feed as `parseMarketSnapshot` gives it, parsed and checked by the native engine with
 * the same rules. A feed the engine declines is handed to JavaScript as served (`parsed: false`).
 */
export type NativeMarketSnapshot = {
  schemaVersion: 4;
  generatedAt: string;
  marketDate: string;
  timezone: string;
  refreshIntervalMinutes: number | null;
  defaultMarket: string;
  marketOrder: string[];
  markets: Record<string, NativeMarket>;
};

/** The saved market feed, parsed. */
export type CachedMarketSnapshot = {
  snapshot: NativeMarketSnapshot;
  savedAt: string | null;
  etag: string | null;
};

/**
 * `fetchMarket`'s result. `parsed: true`: the engine parsed the feed and saved it unless it is
 * older than `currentGeneratedAt` or the saved one. `parsed: false`: the body as served, for
 * `parseMarketSnapshot` to parse (or reject with its own error); nothing is saved.
 */
export type MarketFetchResult =
  | { kind: 'ok'; parsed: true; snapshot: NativeMarketSnapshot; savedAt: string; etag: string | null }
  | { kind: 'ok'; parsed: false; body: string; etag: string | null }
  | { kind: 'not-modified'; etag: string | null }
  | { kind: 'http-error'; status: number }
  | { kind: 'timeout' }
  | { kind: 'network-error'; message: string };

/** `consumeEarlyMarketFetch`'s result: `early` for the launch download, `fresh` for a new one. */
export type ConsumedMarketFetchResult = MarketFetchResult & { source: 'early' | 'fresh' };

// MARK: - Funds (indexed natively)

/** One fund type and how many funds have it, in first-seen order. */
export type NativeUmbrellaSummary = { umbrella: string; count: number };

/**
 * The saved funds, as the Funds tab needs them: the rows stay native (`VadeFundsListView`).
 * `revision` changes whenever the funds do.
 */
export type CachedFundsSummary = {
  fetchedAt: string;
  savedAt: string | null;
  etag: string | null;
  totalCount: number;
  skipped: number;
  revision: number;
  umbrellas: NativeUmbrellaSummary[];
};

export type NativeFundReturns = {
  '1m': number | null;
  '3m': number | null;
  '6m': number | null;
  ytd: number | null;
  '1y': number | null;
  '3y': number | null;
  '5y': number | null;
};

/**
 * One fund for its detail screen. `pricesBuffer` holds one little-endian Float64 per entry of
 * `priceDates` (`NaN` for a missing price), or is `null` when the fund has no usable series.
 */
export type NativeFundDetail = {
  code: string;
  name: string;
  umbrella: string | null;
  risk: number | null;
  returns: NativeFundReturns;
  size: number | null;
  latestPrice: IndexedLatestPrice | null;
  priceDates: string[];
  pricesBuffer: ArrayBuffer | null;
  fetchedAt: string;
  savedAt: string | null;
};

/**
 * `fetchAndIndexFunds`'s result. `indexed: true`: `saved` says whether it replaced the saved funds
 * (it doesn't when `currentFetchedAt`, or the saved funds' `fetchedAt`, is newer; `summary` is then
 * the saved funds'). `indexed: false`: the engine declined the body; `rawBody` is it as served.
 */
export type NativeFundsIndexResult =
  | { kind: 'ok'; indexed: true; summary: CachedFundsSummary; saved: boolean }
  | { kind: 'ok'; indexed: false; rawBody: string; etag: string | null }
  | { kind: 'not-modified'; etag: string | null }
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
  /** The saved market feed was read and parsed (in the background, from `warmBoot`). */
  marketLoadedMs?: number;
  /** The board showed its first rows (`markBoardReady`). */
  boardReadyMs?: number;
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

  /** The safe-area insets at launch, for the first frame's layout. */
  getInitialSafeAreaInsetsSync(): EdgeInsets;
  /** The URL the app was opened with, once (`null` after the first call, or with none). */
  consumeInitialURLSync(): string | null;
  /** The board's first rows are on screen: the engine drops its launch work and starts the refresh. */
  markBoardReady(): void;

  /** The saved market feed, parsed (waits for the launch's read if it is still running). */
  getMarketSnapshotSync(): CachedMarketSnapshot | null;
  /** Downloads and parses the market feed off the JavaScript thread (see {@link MarketFetchResult}). Never rejects. */
  fetchMarket(
    url: string,
    etag: string | null,
    currentGeneratedAt: string | null,
    timeoutMs: number,
  ): Promise<MarketFetchResult>;

  /** The saved funds' summary (`null` with none saved). */
  getFundsSummarySync(): CachedFundsSummary | null;
  /** One saved fund, or `null` when the saved funds don't list `code`. */
  getFundDetailSync(code: string): NativeFundDetail | null;

  /** The region settings' decimal and grouping separators (see {@link LocaleSeparators}). */
  getLocaleSeparatorsSync(): LocaleSeparators;

  /** A GET with `If-None-Match: etag` when `etag` is given, resolved off the JavaScript thread. Never rejects. */
  fetchConditional(url: string, etag: string | null, timeoutMs: number): Promise<FetchResult>;
  /**
   * The launch download's result the first time, parsed as {@link fetchMarket} does (see
   * {@link ConsumedMarketFetchResult}). Never rejects.
   */
  consumeEarlyMarketFetch(url: string, timeoutMs: number): Promise<ConsumedMarketFetchResult>;
  /** Downloads `funds.json` and indexes it into the native archive off the JavaScript thread. Never rejects. */
  fetchAndIndexFunds(
    url: string,
    etag: string | null,
    currentFetchedAt: string | null,
    timeoutMs: number,
  ): Promise<NativeFundsIndexResult>;

  /** Whether iOS lets Vade post notifications. Never prompts. Never rejects. */
  getNotificationPermission(): Promise<NotificationPermissionStatus>;
  /**
   * Asks iOS for permission to post notifications (the system prompt, only the first time; after
   * that it resolves the current answer without prompting). Never rejects.
   */
  requestNotificationPermission(): Promise<NotificationPermissionStatus>;
  /**
   * Posts a local notification at once (no trigger). A notification with the same `id` replaces the
   * earlier one. `path` (the alert's screen) goes in its `userInfo` as `vade.path`, for a tap to open.
   * Resolves whether iOS accepted it; never rejects.
   */
  postNotification(id: string, title: string, body: string, path: string | null): Promise<boolean>;
  /**
   * The screen path of a notification tapped while the app runs, once (`null` after that, or with
   * none). A tap that launches the app becomes the launch URL ({@link consumeInitialURLSync}) instead.
   */
  consumeNotificationPathSync?(): string | null;
  /**
   * Subscribes to `onNotificationTap`, sent when a tapped notification left a path for
   * {@link consumeNotificationPathSync}. Every Expo module object is an event emitter.
   */
  addListener?(eventName: 'onNotificationTap', listener: () => void): { remove(): void };
}

// MARK: - Notifications

/** Whether the system lets Vade post notifications: `undetermined` until the user has been asked. */
export type NotificationPermissionStatus = 'granted' | 'denied' | 'undetermined';

/**
 * Local notifications, the same on iOS (the native module) and on the web build (the browser's
 * `Notification` API, used by the end-to-end tests). `null` where neither is there.
 */
export type VadeNotifications = {
  /** Whether notifications are allowed. Never prompts. Never rejects. */
  getPermission(): Promise<NotificationPermissionStatus>;
  /** Asks for permission (a system prompt only if not asked before). Never rejects. */
  requestPermission(): Promise<NotificationPermissionStatus>;
  /**
   * Posts a notification now; the same `id` replaces an earlier one. Tapping it opens `path` (the
   * alert's screen). Resolves whether it was posted. Never rejects.
   */
  post(id: string, title: string, body: string, path: string): Promise<boolean>;
  /**
   * Calls `listener` with the path of each notification the user taps from now on, and of one tapped
   * since the app's launch link was read that no listener took yet. Each tap reaches one listener
   * once. The path is unchecked: pass it through `isAlertPath` first. Returns the unsubscribe.
   */
  onTap(listener: (path: string) => void): () => void;
};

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
  segments?: ChartXY[][];
  /** The curve packed: every segment's points as `[x0, y0, x1, y1, …]`, one segment after another. */
  segmentXY?: number[];
  /** How many points of `segmentXY` each segment has. */
  segmentCounts?: number[];
  /** A dot per contract on the board's curves; none on a fund's chart. */
  dots?: ChartXY[];
  /** The dots packed: `[x0, y0, x1, y1, …]`. */
  dotXY?: number[];
  /** In x order. A touch picks the nearest by x, as `nearestPointAt`. */
  touchPoints?: ChartTouchPoint[];
  /** The touch points packed: `[x0, y0, …]` in x order, with their keys in `touchKeys`. */
  touchXY?: number[];
  /** Each `touchXY` point's key, what `onSelectKey` reports. */
  touchKeys?: string[];
  /**
   * VoiceOver's read-out for each touch point, in `touchKeys` order. When given, the view owns the
   * selection's read-out: VoiceOver's value is the selected point's entry, and a swipe up or down
   * steps the selection natively (nothing selected: the first point up, the last down; then one at
   * a time, stopping at either end) and reports it with `onSelectKey` instead of `onStep`.
   */
  a11yValues?: string[];
  /** Changing it clears the view's selection (another market, another fund). */
  resetKey?: string;
  gridLines?: ChartGridLine[];
  yLabels?: ChartYLabel[];
  xLabels?: ChartXLabel[];
  spotLine?: ChartSpotLine | null;
  /** The selected point's key; the guide line and the larger dot are drawn on it. */
  selectedKey?: string | null;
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
  /**
   * VoiceOver stepped: `1` for increment (swipe up, next point), `-1` for decrement. Sent only
   * without `a11yValues`.
   */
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

// MARK: - Funds list view

export type FundsPressEvent = NativeSyntheticEvent<{ code: string }>;
export type FundsResultsChangeEvent = NativeSyntheticEvent<{ shown: number; total: number }>;

/**
 * The Funds tab's list, drawn natively over the engine's saved funds: it sorts, searches and filters
 * them itself and draws the Pinned section, the count or heading, the rows, the no-match text and
 * the caption. Its one child, if any, is shown above the rows as the table's header
 * (`headerHeight` points tall) when `stacked`.
 */
export type VadeFundsListViewProps = ViewProps & {
  /** The summary's `revision`: the list reloads the saved funds when it changes. */
  dataRevision: number;
  query: string;
  horizon: '1m' | '3m' | '6m' | 'ytd' | '1y' | '3y' | '5y';
  umbrella: string | null;
  risks: number[];
  pinnedCodes: string[];
  refreshing: boolean;
  footerText: string;
  fontScale: number;
  stacked: boolean;
  textColor?: ColorValue;
  borderColor?: ColorValue;
  primaryColor?: ColorValue;
  positiveColor?: ColorValue;
  negativeColor?: ColorValue;
  decimalSeparator: string;
  groupingSeparator: string;
  headerHeight: number;
  /** Each change scrolls the list to its top. */
  scrollToTopToken: number;
  onPressFund?: (event: FundsPressEvent) => void;
  onRefresh?: () => void;
  onClearFilters?: () => void;
  /** How many funds the list shows after a change, of how many; sent when either changes. */
  onResultsChange?: (event: FundsResultsChangeEvent) => void;
};

export type VadeChartViewComponent = ComponentType<VadeChartViewProps>;
export type VadeSymbolViewComponent = ComponentType<VadeSymbolViewProps>;
export type VadeFundsListViewComponent = ComponentType<VadeFundsListViewProps>;
