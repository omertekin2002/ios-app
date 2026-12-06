/**
 * A contract's yield history on its detail screen: the series of its published annual yield at each
 * archived close, the chart's layout and labels, the spoken summary, the touch and VoiceOver
 * read-out of one close, and the caption under it.
 *
 * Pure module: no React Native imports, so `node --test` can run it directly.
 * Values are read as published, never recalculated: each point is the archived day's own
 * `annualized_yield_percent` for this exact symbol, and the lowest and highest labels are picked
 * from them.
 */

import { isOlderHistory, type HistoryLoadError } from '../data/market/history-load.ts';
import { latestHistoryDate, type MarketHistory } from '../data/market/history.ts';
import { formatPercent } from './format.ts';
import { createLoadReducer, initialLoadState, type LoadAction, type LoadState } from './load-state.ts';
import { formatChartDate, priceChartLayout, widestPriceLabel, type PriceChartLayout, type PriceChartOptions } from './price-chart.ts';

/** The section's heading (a VoiceOver heading). */
export const YIELD_HISTORY_HEADING = 'Yield history';
/** Shown instead of the chart when a contract has fewer than two archived yields. */
export const NOT_ENOUGH_CLOSES = 'Not enough archived closes yet.';
/** Shown when the archive could not be loaded and no copy is saved. */
export const HISTORY_UNAVAILABLE = 'History unavailable.';
/** The caption's line when the archive shown is a saved copy because the refresh failed. */
export const HISTORY_SAVED_COPY = "Couldn't refresh, showing a saved copy.";
/** Spoken while the archive loads. */
export const HISTORY_LOADING = 'Loading yield history';

/** One archived close: its session date and the published annual yield (`null` when none). */
export type HistoryPoint = { date: string; value: number | null };

export type ContractHistorySeries = {
  /** One point per archived session that lists this symbol, in date order. */
  points: HistoryPoint[];
  /**
   * Archived days that list this symbol but were left out because their `date` differs from their
   * `market_date` (captured after midnight and counted from the next day).
   */
  leftOut: number;
};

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
    const value = contract.annualizedYieldPercent;
    points.push({ date: day.date, value: typeof value === 'number' && Number.isFinite(value) ? value : null });
  }
  return { points, leftOut };
}

type Published = { date: string; value: number };

function publishedOf(points: readonly HistoryPoint[]): Published[] {
  return points.filter((point): point is Published => point.value !== null);
}

/** Whether the series has enough published yields (two) to draw a line. */
export function hasEnoughCloses(series: ContractHistorySeries): boolean {
  return publishedOf(series.points).length >= 2;
}

/** The series as the chart layout reads it (a published value per date, `null` for a gap). */
function chartSeries(points: readonly HistoryPoint[]) {
  return points.map((point) => ({ date: point.date, price: point.value }));
}

/** A yield label as the board writes yields, e.g. "35.44%" ("35,44%" with `,` as decimal separator). */
function formatYield(value: number): string {
  return formatPercent(value);
}

/** How many characters the widest y label has, so the chart can leave room for it. */
export function widestYieldLabel(series: ContractHistorySeries): number {
  return widestPriceLabel(chartSeries(series.points), formatYield);
}

/**
 * Places the series in the chart's box, as a fund's price chart does: sessions evenly spaced left to
 * right, the line lifted at a missing yield, labelled with the lowest and highest published yield and
 * the first and last session date.
 */
export function yieldHistoryLayout(
  series: ContractHistorySeries,
  options: Omit<PriceChartOptions, 'format'>,
): PriceChartLayout {
  return priceChartLayout(chartSeries(series.points), { ...options, format: formatYield });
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
 * 32.16%, highest 35.93%". Closes inside the range without a published yield are counted.
 */
export function yieldHistoryAccessibilityLabel(series: ContractHistorySeries): string {
  const published = publishedOf(series.points);
  const first = published[0];
  const last = published.at(-1);
  if (first === undefined || last === undefined) return 'Annual yield: no archived closes.';
  if (published.length === 1) return `Annual yield at 1 close, ${formatChartDate(first.date)}: ${formatYield(first.value)}`;

  let lowest = first;
  let highest = first;
  for (const point of published) {
    if (point.value < lowest.value) lowest = point;
    if (point.value > highest.value) highest = point;
  }
  const firstIndex = series.points.findIndex((point) => point.date === first.date);
  const lastIndex = series.points.findIndex((point) => point.date === last.date);
  const missing = lastIndex - firstIndex + 1 - published.length;
  const closes = `${published.length} closes${missing > 0 ? ` (${missing} more without a published yield)` : ''}`;
  const values =
    lowest.value === highest.value
      ? `every one ${formatYield(lowest.value)}`
      : `lowest ${formatYield(lowest.value)}, highest ${formatYield(highest.value)}`;
  return `Annual yield at ${closes} from ${dateRange(first.date, last.date)}, ${values}`;
}

/** The read-out line above the yield history chart for a selected close, and what VoiceOver reads for it. */
export type HistoryReadout = { text: string; accessibilityLabel: string };

/** Shown in the read-out line while no close on the chart is selected. */
export const HISTORY_READOUT_HINT = 'Tap the chart to read a close';

/** VoiceOver's hint for the yield history chart, which a swipe up or down steps through close by close. */
export const HISTORY_STEP_HINT = 'Swipe up or down to read each close';

/**
 * The read-out for a selected close, from published values only: its session date as the chart's
 * labels show it and its published annual yield as the board writes yields, e.g.
 * "4 Dec 2026 · 35.44%". `price` is the chart layout's name for the plotted value, here the yield.
 */
export function historyReadoutOf(point: { date: string; price: number }): HistoryReadout {
  const date = formatChartDate(point.date);
  const value = formatYield(point.price);
  return { text: `${date} · ${value}`, accessibilityLabel: `Annual yield on ${date}: ${value}` };
}

/**
 * The session dates a tap, scrub or VoiceOver swipe can select on the chart, in date order: the
 * layout's drawn points, so a close without a published yield is never one of them.
 */
export function selectableCloses(layout: Pick<PriceChartLayout, 'points'>): string[] {
  return layout.points.map((point) => point.date);
}

/**
 * The caption under the chart: where the closes come from and the archive's latest day, then, when
 * closes were left out or the archive is a saved copy, a line each.
 */
export function yieldHistoryCaption(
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

/** What the "Yield history" section shows for one market's archive. */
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
