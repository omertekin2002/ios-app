/**
 * The board's implied annual yield curve: which contracts it draws, where each point goes on
 * screen, and the sentence screen readers speak for it.
 *
 * Pure module: no React Native imports, so `node --test` can run it directly.
 * Values are read as published, never recalculated: the curve only places them on screen.
 */

import type { Market } from '../data/market/schema.ts';
import { isAvailable } from './board.ts';
import { formatDays, formatPercent } from './format.ts';
import {
  MIN_LABEL_GAP,
  plotAreaOf,
  round2,
  separate,
  yDomainOf,
  yScale,
  yTicksOf,
  type Padding,
  type PlotArea,
  type Tick,
} from './scale.ts';

// The touch read-out's nearest-point search is shared with the fund price chart.
export { nearestPointAt } from './chart-touch.ts';
export { MIN_LABEL_GAP, niceStep, TARGET_Y_STEPS, Y_HEADROOM, type Padding, type Tick } from './scale.ts';

/** One contract on the curve: its days to maturity (x) and published annual yield (y). */
export type CurvePoint = {
  symbol: string;
  days: number;
  yieldPercent: number;
};

/**
 * The curve's points: one per available contract with a published annual yield, sorted by days
 * to maturity. Contracts without a yield or that are not available are left out, never drawn as 0.
 */
export function curvePointsOf(market: Market): CurvePoint[] {
  const points: CurvePoint[] = [];
  for (const contract of market.contracts) {
    const days = contract.daysToMaturity as number | null;
    const yieldPercent = contract.annualizedYieldPercent;
    if (!isAvailable(contract) || days === null || yieldPercent === null) continue;
    if (!Number.isFinite(days) || !Number.isFinite(yieldPercent)) continue;
    points.push({ symbol: contract.symbol, days, yieldPercent });
  }
  // A stable sort keeps the published order for contracts with the same days.
  return points.sort((a, b) => a.days - b.days);
}

export type CurveLayoutOptions = {
  width: number;
  height: number;
  padding: number | Padding;
  /**
   * How far apart (in screen units) two labels' centres must be so their text can't overlap:
   * {@link MIN_LABEL_GAP} when absent, more for labels drawn larger at a bigger text size.
   */
  labelGap?: number;
};

/** A point placed on screen, with the values it stands for. */
export type PlacedPoint = CurvePoint & { x: number; y: number };

/** A y-axis label: a published value, its text as the chart formats it, and where it goes. */
export type YLabel = { value: number; text: string; y: number };

/** An x-axis label: a maturity in days, its text as `formatDays` shows it, and where it goes. */
export type XLabel = { value: number; text: string; x: number };

/** A chart across maturities, whatever value it plots (the yield curve or the price curve). */
export type TermLayout<P> = {
  points: Array<P & { x: number; y: number }>;
  /** SVG path through every point in order (`M x y L x y …`); empty with no points. */
  path: string;
  /** The y-axis range drawn, with headroom and rounded to ticks; `null` with no points. */
  yDomain: { min: number; max: number } | null;
  /** Round values across `yDomain` for grid lines, with their screen y. */
  yTicks: Tick[];
  /** The published lowest and highest values (one label when they are equal), highest first. */
  yLabels: YLabel[];
  /** The first and last maturity (one when they are the same). */
  xLabels: XLabel[];
  /** The plotting area inside the padding. */
  plot: PlotArea;
  /** Maps a value to its screen y; `null` with no points. */
  yOf: ((value: number) => number) | null;
};

export type CurveLayout = Omit<TermLayout<CurvePoint>, 'yOf'>;

/**
 * The smallest y span drawn, in percentage points. A curve flatter than this is drawn in the
 * middle of a 1-point range, so a few basis points of noise don't fill the whole chart.
 */
export const MIN_Y_SPAN = 1;

/** How a {@link termLayoutOf} chart reads, labels and scales its plotted value. */
export type TermScale<P> = {
  /** The published value a point stands for. */
  valueOf: (point: P) => number;
  /** A y label's text for a published value. */
  format: (value: number) => string;
  /** The smallest y span drawn for these values. */
  minSpan: (min: number, max: number) => number;
  /** Values that are not points but must still be inside the y range (e.g. a reference line). */
  include?: readonly number[];
};

/**
 * Places points across maturities in a `width` × `height` box: maturity runs left to right from the
 * first to the last point, the value bottom to top over a padded range with round grid values that
 * also covers every `include` value. A single point (or points all at the same maturity) sits in the
 * horizontal middle. The y labels are the lowest and highest point, never an `include` value.
 */
export function termLayoutOf<P extends { days: number }>(
  points: readonly P[],
  scale: TermScale<P>,
  options: CurveLayoutOptions,
): TermLayout<P> {
  const plot = plotAreaOf(options.width, options.height, options.padding);
  if (points.length === 0) {
    return { points: [], path: '', yDomain: null, yTicks: [], yLabels: [], xLabels: [], plot, yOf: null };
  }

  const sorted = [...points].sort((a, b) => a.days - b.days);
  const values = sorted.map(scale.valueOf);
  const minValue = Math.min(...values);
  const maxValue = Math.max(...values);
  const extra = (scale.include ?? []).filter((value) => Number.isFinite(value));
  const low = Math.min(minValue, ...extra);
  const high = Math.max(maxValue, ...extra);
  const domain = yDomainOf(low, high, scale.minSpan(low, high));
  const yOf = yScale(domain, plot);

  const firstDays = (sorted[0] as P).days;
  const lastDays = (sorted[sorted.length - 1] as P).days;
  const xOf = (days: number) =>
    round2(
      lastDays === firstDays
        ? plot.left + plot.width / 2
        : plot.left + ((days - firstDays) / (lastDays - firstDays)) * plot.width,
    );

  const placed = sorted.map((point) => ({ ...point, x: xOf(point.days), y: yOf(scale.valueOf(point)) }));
  const path = placed.map((point, i) => `${i === 0 ? 'M' : 'L'}${point.x} ${point.y}`).join(' ');

  const yTicks = yTicksOf(domain, yOf);

  let yLabels: YLabel[];
  if (minValue === maxValue) {
    yLabels = [{ value: maxValue, text: scale.format(maxValue), y: yOf(maxValue) }];
  } else {
    const [upper, lower] = separate(
      yOf(maxValue),
      yOf(minValue),
      plot.top,
      plot.top + plot.height,
      options.labelGap ?? MIN_LABEL_GAP,
    );
    yLabels = [
      { value: maxValue, text: scale.format(maxValue), y: round2(upper) },
      { value: minValue, text: scale.format(minValue), y: round2(lower) },
    ];
  }

  const xLabels: XLabel[] = [{ value: firstDays, text: formatDays(firstDays), x: xOf(firstDays) }];
  if (lastDays !== firstDays) xLabels.push({ value: lastDays, text: formatDays(lastDays), x: xOf(lastDays) });

  return {
    points: placed,
    path,
    yDomain: { min: domain.min, max: domain.max },
    yTicks,
    yLabels,
    xLabels,
    plot,
    yOf,
  };
}

/**
 * Places the curve's points in a `width` × `height` box: maturity runs left to right from the
 * first to the last contract, yield bottom to top over a padded range with round grid values.
 * A single point (or points all at the same maturity) sits in the horizontal middle.
 */
export function curveLayout(points: CurvePoint[], options: CurveLayoutOptions): CurveLayout {
  const { yOf: _yOf, ...layout } = termLayoutOf(
    points,
    { valueOf: (point) => point.yieldPercent, format: (value) => formatPercent(value), minSpan: () => MIN_Y_SPAN },
    options,
  );
  return layout;
}

/** How many characters the widest y label has (the lowest or highest yield); 0 with no points. */
export function widestCurveLabel(points: readonly CurvePoint[]): number {
  if (points.length === 0) return 0;
  const yields = points.map((point) => point.yieldPercent);
  return Math.max(formatPercent(Math.min(...yields)).length, formatPercent(Math.max(...yields)).length);
}

function contractsText(count: number): string {
  return `${count} ${count === 1 ? 'contract' : 'contracts'}`;
}

/**
 * One sentence for VoiceOver, e.g. "USD/TRY implied annual yield curve, 16 contracts, from 35.44%
 * at 30 days to 31.77% at 486 days, lowest 31.40%, highest 35.70%."
 */
export function curveAccessibilityLabel(market: Market, points: CurvePoint[]): string {
  const title = `${market.pair} implied annual yield curve`;
  if (points.length === 0) return `${title}: no contracts with a published yield.`;
  const sorted = [...points].sort((a, b) => a.days - b.days);
  const first = sorted[0] as CurvePoint;
  const at = (point: CurvePoint) => `${formatPercent(point.yieldPercent)} at ${formatDays(point.days)}`;
  if (sorted.length === 1) return `${title}, 1 contract, ${at(first)}.`;
  const last = sorted[sorted.length - 1] as CurvePoint;
  const yields = sorted.map((point) => point.yieldPercent);
  return (
    `${title}, ${contractsText(sorted.length)}, from ${at(first)} to ${at(last)}, ` +
    `lowest ${formatPercent(Math.min(...yields))}, highest ${formatPercent(Math.max(...yields))}.`
  );
}

/** The read-out line above the curve for a selected contract, and what VoiceOver reads for it. */
export type CurveReadout = { text: string; accessibilityLabel: string };

/** Shown in the read-out line while no contract on the curve is selected. */
export const CURVE_READOUT_HINT = 'Tap the curve to read a contract';

/** VoiceOver's hint for the board's curves, which a swipe up or down steps through. */
export const CURVE_STEP_HINT = 'Swipe up or down to read each contract';

/**
 * The read-out for a selected point, from published values only, formatted as the board's rows
 * format them: "USDTRYZ2026 · 35.44% · 30 days".
 */
export function curveReadoutOf(market: Market, point: CurvePoint): CurveReadout {
  const yieldText = formatPercent(point.yieldPercent);
  const daysText = formatDays(point.days);
  return {
    text: `${point.symbol} · ${yieldText} · ${daysText}`,
    accessibilityLabel: `${market.pair} ${point.symbol}: annual yield ${yieldText}, ${daysText} to maturity`,
  };
}
