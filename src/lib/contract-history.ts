/**
 * A contract's history on its detail screen, in two views a Yield/Price switch picks between: the
 * series of its published annual yield, or of its published last price, at each archived close; a
 * market's published spot price at each archived close on its spot screen; the chart's layout and
 * labels, the spoken summary, the touch and VoiceOver read-out of one close, and the caption under it.
 *
 * Pure module: no React Native imports, so `node --test` can run it directly.
 * Values are read as published, never recalculated: each point is the archived day's own
 * `annualized_yield_percent` or `last` for this exact symbol (or its market's `spot.last`), and the
 * lowest and highest labels are picked from them.
 */

import type { CurveKind } from '../data/market/curve-preference.ts';
import { isOlderHistory, type HistoryLoadError } from '../data/market/history-load.ts';
import { latestHistoryDate, type MarketHistory } from '../data/market/history.ts';
import { formatPercent, formatPrice } from './format.ts';
import { createLoadReducer, initialLoadState, type LoadAction, type LoadState } from './load-state.ts';
import { formatChartDate, priceChartLayout, widestPriceLabel, type PriceChartLayout, type PriceChartOptions } from './price-chart.ts';

/** The section's heading (a VoiceOver heading). */
export const HISTORY_HEADING = 'History';
/** What VoiceOver calls each segment of the section's Yield/Price switch. */
export const HISTORY_SWITCH_LABELS: Readonly<Record<CurveKind, string>> = {
  yield: 'Yield history',
  price: 'Price history',
};
/** Shown instead of the chart when a contract has fewer than two published values in the view shown. */
export const NOT_ENOUGH_CLOSES = 'Not enough archived closes yet.';
/** Shown when the archive could not be loaded and no copy is saved. */
export const HISTORY_UNAVAILABLE = 'History unavailable.';
/** The caption's line when the archive shown is a saved copy because the refresh failed. */
export const HISTORY_SAVED_COPY = "Couldn't refresh, showing a saved copy.";
/** Spoken while the archive loads. */
export const HISTORY_LOADING = 'Loading history';

/** One archived close: its session date and the published value shown (`null` when none). */
export type HistoryPoint = { date: string; value: number | null };

export type ContractHistorySeries = {
  /** One point per archived session that lists this symbol, in date order. */
  points: HistoryPoint[];
  /**
   * Archived days that list this symbol but were left out because their `date` differs from their
   * `market_date` (captured after midnight and counted from the next day). Always 0 for prices.
   */
  leftOut: number;
};

/** Reads `value` as a published number, `null` (a gap, never 0) when it is missing or not finite. */
function publishedValue(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * The series for `symbol`: one point per archived day that lists this exact symbol, with that day's
 * published annual yield. Days captured after midnight (`date` ≠ `market_date`) are left out and
 * counted; days that don't list the symbol (before it was listed, after it expired) are no points.
 */
export function contractHistorySeries(history: MarketHistory, symbol: string): ContractHistorySeries {
  const points: HistoryPoint[] = [];
  let leftOut = 0;
  for (const day of history.days) {
    const contract = day.market.contracts.find((candidate) => candidate.symbol === symbol);
    if (contract === undefined) continue;
    if (day.date !== day.marketDate) {
      leftOut += 1;
      continue;
    }
    points.push({ date: day.date, value: publishedValue(contract.annualizedYieldPercent) });
  }
  return { points, leftOut };
}

/**
 * The price series for `symbol`: one point per archived day that lists this exact symbol, with that
 * day's published last price. Unlike the yield series, days captured after midnight (`date` ≠
 * `market_date`) are kept: the price is what was published for that session, only a yield's days to
 * maturity would be counted from the wrong day.
 */
export function contractPriceSeries(history: MarketHistory, symbol: string): ContractHistorySeries {
  const points: HistoryPoint[] = [];
  for (const day of history.days) {
    const contract = day.market.contracts.find((candidate) => candidate.symbol === symbol);
    if (contract === undefined) continue;
    points.push({ date: day.date, value: publishedValue(contract.last) });
  }
  return { points, leftOut: 0 };
}

/**
 * How many decimals the archive's prices are written with: the latest archived day's
 * `price_digits`, as the board writes that market's prices. 2 when the archive has no day (and so no
 * price to write).
 */
export function historyPriceDigits(history: MarketHistory): number {
  return history.days.at(-1)?.market.priceDigits ?? 2;
}

/**
 * The spot screen's series: one point per readable archived day, with the spot price futuresyield
 * published with that session (`market.spot.last`). As in the contract's price view, days captured
 * after midnight (`date` ≠ `market_date`) are kept, since the price is what was published for that
 * session. A non-finite value is a gap, never 0.
 */
export function spotHistorySeries(history: MarketHistory): ContractHistorySeries {
  return {
    points: history.days.map((day) => ({ date: day.date, value: publishedValue(day.market.spot.last) })),
    leftOut: 0,
  };
}

/** What one view of the history chart plots, and how it names and writes its values. */
export type HistoryMeasure = {
  curve: CurveKind;
  /** The value's name in the spoken summary and the read-out, e.g. "Annual yield". */
  name: string;
  /** The value's short name for a close without one, e.g. "yield" in "without a published yield". */
  shortName: string;
  /** Writes a published value as the board does. */
  format: (value: number) => string;
};

/** The yield view: the archived annual yield, written as the board writes yields, e.g. "35.44%". */
export const YIELD_MEASURE: HistoryMeasure = {
  curve: 'yield',
  name: 'Annual yield',
  shortName: 'yield',
  format: (value) => formatPercent(value),
};

/** The price view: the published last price in the market's `price_digits`, e.g. "52.1200". */
export function priceMeasure(priceDigits: number): HistoryMeasure {
  return { curve: 'price', name: 'Last price', shortName: 'price', format: (value) => formatPrice(value, priceDigits) };
}

/**
 * The spot chart's measure: the published spot price in the market's `price_digits`, read out as
 * "Spot on 4 Dec 2026: 51.2062".
 */
export function spotMeasure(priceDigits: number): HistoryMeasure {
  return { curve: 'price', name: 'Spot', shortName: 'spot', format: (value) => formatPrice(value, priceDigits) };
}

/** The series and measure the spot screen's "History" section charts. */
export function spotHistoryOf(history: MarketHistory): { series: ContractHistorySeries; measure: HistoryMeasure } {
  return { series: spotHistorySeries(history), measure: spotMeasure(historyPriceDigits(history)) };
}

/** The series and measure `curve` shows for `symbol`. */
export function contractHistoryOf(
  history: MarketHistory,
  symbol: string,
  curve: CurveKind,
): { series: ContractHistorySeries; measure: HistoryMeasure } {
  return curve === 'price'
    ? { series: contractPriceSeries(history, symbol), measure: priceMeasure(historyPriceDigits(history)) }
    : { series: contractHistorySeries(history, symbol), measure: YIELD_MEASURE };
}

type Published = { date: string; value: number };

function publishedOf(points: readonly HistoryPoint[]): Published[] {
  return points.filter((point): point is Published => point.value !== null);
}

/** Whether the series has enough published values (two) to draw a line. */
export function hasEnoughCloses(series: ContractHistorySeries): boolean {
  return publishedOf(series.points).length >= 2;
}

/** The series as the chart layout reads it (a published value per date, `null` for a gap). */
function chartSeries(points: readonly HistoryPoint[]) {
  return points.map((point) => ({ date: point.date, price: point.value }));
}

/** How many characters the widest y label has, so the chart can leave room for it. */
export function widestHistoryLabel(series: ContractHistorySeries, measure: HistoryMeasure): number {
  return widestPriceLabel(chartSeries(series.points), measure.format);
}

/**
 * Places the series in the chart's box, as a fund's price chart does: sessions evenly spaced left to
 * right, the line lifted at a missing value, labelled with the lowest and highest published value
 * (written by `measure`) and the first and last session date.
 */
export function historyLayout(
  series: ContractHistorySeries,
  measure: HistoryMeasure,
  options: Omit<PriceChartOptions, 'format'>,
): PriceChartLayout {
  return priceChartLayout(chartSeries(series.points), { ...options, format: measure.format });
}

/** "27 Oct to 4 Dec 2026" in one year, "29 Dec 2026 to 2 Jan 2027" across two. */
function dateRange(first: string, last: string): string {
  const from = formatChartDate(first);
  const to = formatChartDate(last);
  if (first.slice(0, 4) === last.slice(0, 4) && from.endsWith(` ${first.slice(0, 4)}`)) {
    return `${from.slice(0, -5)} to ${to}`;
  }
  return `${from} to ${to}`;
}

/**
 * The chart's spoken summary, e.g. "Annual yield at 24 closes from 27 Oct to 4 Dec 2026, lowest
 * 32.16%, highest 35.93%" or "Last price at 8 closes from 10 Nov to 1 Dec 2026, lowest 52.1200,
 * highest 52.2720". Closes inside the range without a published value are counted.
 */
export function historyAccessibilityLabel(series: ContractHistorySeries, measure: HistoryMeasure): string {
  const { name, format } = measure;
  const published = publishedOf(series.points);
  const first = published[0];
  const last = published.at(-1);
  if (first === undefined || last === undefined) return `${name}: no archived closes.`;
  if (published.length === 1) return `${name} at 1 close, ${formatChartDate(first.date)}: ${format(first.value)}`;

  let lowest = first;
  let highest = first;
  for (const point of published) {
    if (point.value < lowest.value) lowest = point;
    if (point.value > highest.value) highest = point;
  }
  const firstIndex = series.points.findIndex((point) => point.date === first.date);
  const lastIndex = series.points.findIndex((point) => point.date === last.date);
  const missing = lastIndex - firstIndex + 1 - published.length;
  const closes = `${published.length} closes${missing > 0 ? ` (${missing} more without a published ${measure.shortName})` : ''}`;
  const values =
    lowest.value === highest.value
      ? `every one ${format(lowest.value)}`
      : `lowest ${format(lowest.value)}, highest ${format(highest.value)}`;
  return `${name} at ${closes} from ${dateRange(first.date, last.date)}, ${values}`;
}

/** The read-out line above the history chart for a selected close, and what VoiceOver reads for it. */
export type HistoryReadout = { text: string; accessibilityLabel: string };

/** Shown in the read-out line while no close on the chart is selected. */
export const HISTORY_READOUT_HINT = 'Tap the chart to read a close';

/** VoiceOver's hint for the history chart, which a swipe up or down steps through close by close. */
export const HISTORY_STEP_HINT = 'Swipe up or down to read each close';

/**
 * The read-out for a selected close, from published values only: its session date as the chart's
 * labels show it and its published value as the board writes it, e.g. "4 Dec 2026 · 35.44%" (VoiceOver:
 * "Annual yield on 4 Dec 2026: 35.44%") or "4 Dec 2026 · 52.1200" ("Last price on 4 Dec 2026:
 * 52.1200"). `price` is the chart layout's name for the plotted value, whichever it is.
 */
export function historyReadoutOf(point: { date: string; price: number }, measure: HistoryMeasure): HistoryReadout {
  const date = formatChartDate(point.date);
  const value = measure.format(point.price);
  return { text: `${date} · ${value}`, accessibilityLabel: `${measure.name} on ${date}: ${value}` };
}

/**
 * The session dates a tap, scrub or VoiceOver swipe can select on the chart, in date order: the
 * layout's drawn points, so a close without a published value is never one of them.
 */
export function selectableCloses(layout: Pick<PriceChartLayout, 'points'>): string[] {
  return layout.points.map((point) => point.date);
}

/**
 * The caption under the chart: where the closes come from and the archive's latest day, then, when
 * closes were left out (the yield view only) or the archive is a saved copy, a line each.
 */
export function historyCaption(
  history: MarketHistory,
  series: ContractHistorySeries,
  savedCopy: boolean,
): string[] {
  const latestDate = latestHistoryDate(history);
  const latest = latestDate === null ? '' : `, latest ${formatChartDate(latestDate)}`;
  const lines = [`End-of-day closes from futuresyield's history archive${latest}.`];
  if (series.leftOut > 0) {
    lines.push(
      series.leftOut === 1
        ? "1 close captured after midnight isn't shown."
        : `${series.leftOut} closes captured after midnight aren't shown.`,
    );
  }
  if (savedCopy) lines.push(HISTORY_SAVED_COPY);
  return lines;
}

/**
 * The caption under the spot screen's chart: what the values are (futuresyield's spot reference,
 * which can be aligned to the futures' last trade, so not an independent daily close) and the
 * archive's latest day, then a line when the archive is a saved copy.
 */
export function spotHistoryCaption(history: MarketHistory, savedCopy: boolean): string[] {
  const latestDate = latestHistoryDate(history);
  const latest = latestDate === null ? '' : `, latest ${formatChartDate(latestDate)}`;
  const lines = [`futuresyield's spot reference at each end-of-day close${latest}.`];
  if (savedCopy) lines.push(HISTORY_SAVED_COPY);
  return lines;
}

// --- load state, one per market ---

/** One market's archive: the shared load state (cache first, then a refresh). */
export type HistoryState = LoadState<MarketHistory, HistoryLoadError>;

const historyReducer = createLoadReducer<MarketHistory, HistoryLoadError>(isOlderHistory);

/** Every market's archive state that has been started, by market key. */
export type HistoriesState = Readonly<Record<string, HistoryState>>;

export type HistoriesAction = { market: string; action: LoadAction<MarketHistory, HistoryLoadError> };

/** Applies one market's load action, leaving the other markets as they are. */
export function historiesReducer(state: HistoriesState, { market, action }: HistoriesAction): HistoriesState {
  return { ...state, [market]: historyReducer(state[market] ?? initialLoadState, action) };
}

/** What the "History" section shows for one market's archive. */
export type HistoryView =
  | { kind: 'loading' }
  | { kind: 'unavailable' }
  /** `savedCopy`: the last refresh failed, so this is the copy saved earlier. */
  | { kind: 'ready'; history: MarketHistory; savedCopy: boolean };

/**
 * The section's state: the archive once there is one (from the cache or the network), a spinner
 * until the cache is read and while a refresh runs without one, and "History unavailable." when the
 * refresh failed with nothing saved.
 */
export function historyViewOf(state: HistoryState | undefined): HistoryView {
  if (state === undefined) return { kind: 'loading' };
  if (state.snapshot !== null) return { kind: 'ready', history: state.snapshot, savedCopy: state.error !== null };
  if (!state.cacheRead || state.refreshing || state.error === null) return { kind: 'loading' };
  return { kind: 'unavailable' };
}
