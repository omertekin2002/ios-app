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
};

/** A point placed on screen, with the values it stands for. */
export type PlacedPoint = CurvePoint & { x: number; y: number };

/** A y-axis label: a published value, its text as `formatPercent` shows it, and where it goes. */
export type YLabel = { value: number; text: string; y: number };

/** An x-axis label: a maturity in days, its text as `formatDays` shows it, and where it goes. */
export type XLabel = { value: number; text: string; x: number };

export type CurveLayout = {
  points: PlacedPoint[];
  /** SVG path through every point in order (`M x y L x y …`); empty with no points. */
  path: string;
  /** The y-axis range drawn, with headroom and rounded to ticks; `null` with no points. */
  yDomain: { min: number; max: number } | null;
  /** Round values across `yDomain` for grid lines, with their screen y. */
  yTicks: Tick[];
  /** The published lowest and highest yields (one label when they are equal), highest first. */
  yLabels: YLabel[];
  /** The first and last maturity (one when they are the same). */
  xLabels: XLabel[];
  /** The plotting area inside the padding. */
  plot: PlotArea;
};

/**
 * The smallest y span drawn, in percentage points. A curve flatter than this is drawn in the
 * middle of a 1-point range, so a few basis points of noise don't fill the whole chart.
 */
export const MIN_Y_SPAN = 1;

/**
 * Places the curve's points in a `width` × `height` box: maturity runs left to right from the
 * first to the last contract, yield bottom to top over a padded range with round grid values.
 * A single point (or points all at the same maturity) sits in the horizontal middle.
 */
export function curveLayout(points: CurvePoint[], options: CurveLayoutOptions): CurveLayout {
  const plot = plotAreaOf(options.width, options.height, options.padding);
  if (points.length === 0) {
    return { points: [], path: '', yDomain: null, yTicks: [], yLabels: [], xLabels: [], plot };
  }

  const sorted = [...points].sort((a, b) => a.days - b.days);
  const yields = sorted.map((point) => point.yieldPercent);
  const minYield = Math.min(...yields);
  const maxYield = Math.max(...yields);
  const domain = yDomainOf(minYield, maxYield, MIN_Y_SPAN);
  const yOf = yScale(domain, plot);

  const firstDays = (sorted[0] as CurvePoint).days;
  const lastDays = (sorted[sorted.length - 1] as CurvePoint).days;
  const xOf = (days: number) =>
    round2(
      lastDays === firstDays
        ? plot.left + plot.width / 2
        : plot.left + ((days - firstDays) / (lastDays - firstDays)) * plot.width,
    );

  const placed = sorted.map((point) => ({ ...point, x: xOf(point.days), y: yOf(point.yieldPercent) }));
  const path = placed.map((point, i) => `${i === 0 ? 'M' : 'L'}${point.x} ${point.y}`).join(' ');

  const yTicks = yTicksOf(domain, yOf);

  let yLabels: YLabel[];
  if (minYield === maxYield) {
    yLabels = [{ value: maxYield, text: formatPercent(maxYield), y: yOf(maxYield) }];
  } else {
    const [upper, lower] = separate(yOf(maxYield), yOf(minYield), plot.top, plot.top + plot.height);
    yLabels = [
      { value: maxYield, text: formatPercent(maxYield), y: round2(upper) },
      { value: minYield, text: formatPercent(minYield), y: round2(lower) },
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
  };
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

/**
 * The placed point closest to a touch at `x` (in the same coordinates as the layout), for the
 * curve's touch read-out. A touch left or right of the plot gets the first or last point. On a tie
 * (two points equally close, or several contracts at the same maturity) the first in the curve's
 * order wins, so the result is stable. `null` with no points.
 */
export function nearestPointAt(layout: Pick<CurveLayout, 'points'>, x: number): PlacedPoint | null {
  let nearest: PlacedPoint | null = null;
  let nearestDistance = Infinity;
  for (const point of layout.points) {
    const distance = Math.abs(point.x - x);
    // Strictly closer only: an equally close later point never replaces an earlier one.
    if (distance < nearestDistance) {
      nearest = point;
      nearestDistance = distance;
    }
  }
  return nearest;
}

/** The read-out line above the curve for a selected contract, and what VoiceOver reads for it. */
export type CurveReadout = { text: string; accessibilityLabel: string };

/** Shown in the read-out line while no contract on the curve is selected. */
export const CURVE_READOUT_HINT = 'Tap the curve to read a contract';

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
