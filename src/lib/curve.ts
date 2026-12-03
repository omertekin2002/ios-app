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

export type Padding = { top: number; right: number; bottom: number; left: number };

export type CurveLayoutOptions = {
  width: number;
  height: number;
  padding: number | Padding;
};

/** A point placed on screen, with the values it stands for. */
export type PlacedPoint = CurvePoint & { x: number; y: number };

export type Tick = { value: number; position: number };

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
  plot: { left: number; top: number; width: number; height: number };
};

/**
 * The smallest y span drawn, in percentage points. A curve flatter than this is drawn in the
 * middle of a 1-point range, so a few basis points of noise don't fill the whole chart.
 */
export const MIN_Y_SPAN = 1;
/** Extra room above and below the data, as a share of its span. */
export const Y_HEADROOM = 0.1;
/** Roughly how many grid steps to aim for; the actual count is between this and this + 2. */
export const TARGET_Y_STEPS = 4;
/** Two y labels closer than this (in screen units) are pushed apart so the text can't overlap. */
export const MIN_LABEL_GAP = 14;

function paddingOf(padding: number | Padding): Padding {
  return typeof padding === 'number'
    ? { top: padding, right: padding, bottom: padding, left: padding }
    : padding;
}

/** The smallest of 1, 2, 5 or 10 × a power of ten that is at least `rough`. */
export function niceStep(rough: number): number {
  if (!(rough > 0) || !Number.isFinite(rough)) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const normalized = rough / magnitude;
  const factor = [1, 2, 5, 10].find((candidate) => candidate >= normalized - 1e-9) ?? 10;
  return factor * magnitude;
}

/** Removes floating-point noise from a multiple of `step` (0.30000000000000004 → 0.3). */
function roundToStep(value: number, step: number): number {
  const decimals = Math.max(0, -Math.floor(Math.log10(step)));
  const rounded = Number((Math.round(value / step) * step).toFixed(decimals));
  return Object.is(rounded, -0) ? 0 : rounded;
}

function yDomainOf(min: number, max: number): { min: number; max: number; step: number } {
  let low = min;
  let high = max;
  if (high - low < MIN_Y_SPAN) {
    const middle = (low + high) / 2;
    low = middle - MIN_Y_SPAN / 2;
    high = middle + MIN_Y_SPAN / 2;
  }
  const headroom = (high - low) * Y_HEADROOM;
  low -= headroom;
  high += headroom;
  const step = niceStep((high - low) / TARGET_Y_STEPS);
  return {
    min: roundToStep(Math.floor(low / step) * step, step),
    max: roundToStep(Math.ceil(high / step) * step, step),
    step,
  };
}

function round2(value: number): number {
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/** Spreads two label centres to at least {@link MIN_LABEL_GAP} apart, kept inside `[top, bottom]`. */
function separate(upper: number, lower: number, top: number, bottom: number): [number, number] {
  if (lower - upper >= MIN_LABEL_GAP) return [upper, lower];
  const middle = (upper + lower) / 2;
  let newUpper = middle - MIN_LABEL_GAP / 2;
  let newLower = middle + MIN_LABEL_GAP / 2;
  if (newUpper < top) {
    newUpper = top;
    newLower = top + MIN_LABEL_GAP;
  } else if (newLower > bottom) {
    newLower = bottom;
    newUpper = bottom - MIN_LABEL_GAP;
  }
  return [newUpper, newLower];
}

/**
 * Places the curve's points in a `width` × `height` box: maturity runs left to right from the
 * first to the last contract, yield bottom to top over a padded range with round grid values.
 * A single point (or points all at the same maturity) sits in the horizontal middle.
 */
export function curveLayout(points: CurvePoint[], options: CurveLayoutOptions): CurveLayout {
  const padding = paddingOf(options.padding);
  const plot = {
    left: padding.left,
    top: padding.top,
    width: Math.max(0, options.width - padding.left - padding.right),
    height: Math.max(0, options.height - padding.top - padding.bottom),
  };
  if (points.length === 0) {
    return { points: [], path: '', yDomain: null, yTicks: [], yLabels: [], xLabels: [], plot };
  }

  const sorted = [...points].sort((a, b) => a.days - b.days);
  const yields = sorted.map((point) => point.yieldPercent);
  const minYield = Math.min(...yields);
  const maxYield = Math.max(...yields);
  const domain = yDomainOf(minYield, maxYield);
  const yOf = (value: number) =>
    round2(plot.top + ((domain.max - value) / (domain.max - domain.min)) * plot.height);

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

  const yTicks: Tick[] = [];
  const count = Math.round((domain.max - domain.min) / domain.step);
  for (let i = 0; i <= count; i++) {
    const value = roundToStep(domain.min + i * domain.step, domain.step);
    yTicks.push({ value, position: yOf(value) });
  }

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
