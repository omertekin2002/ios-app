/**
 * The board's futures price curve: which contracts it draws, where each point and the spot
 * reference line go on screen, and the sentences screen readers speak for it.
 *
 * Pure module: no React Native imports, so `node --test` can run it directly.
 * Prices are read as published, never recalculated: the curve only places them on screen. The
 * layout maths (maturity across, value up, labels) is the yield curve's, from `curve.ts`.
 */

import type { Market } from '../data/market/schema.ts';
import { isAvailable } from './board.ts';
import { termLayoutOf, type CurveLayoutOptions, type TermLayout } from './curve.ts';
import { formatDays, formatPrice } from './format.ts';
import { MIN_LABEL_GAP, round2 } from './scale.ts';

/** One contract on the price curve: its days to maturity (x) and published last price (y). */
export type PriceCurvePoint = {
  symbol: string;
  days: number;
  price: number;
};

/** Shown instead of the price curve when fewer than two contracts have a published price. */
export const NOT_ENOUGH_PRICED_CONTRACTS = 'Not enough contracts with a price to draw a curve.';

/**
 * The smallest y span drawn, as a share of the price: a curve (with its spot) that spans less than
 * 1% is drawn in the middle of a 1% range, so tiny differences don't fill the whole chart.
 */
export const MIN_RELATIVE_Y_SPAN = 0.01;

/**
 * The price curve's points: one per available contract with a published last price and days to
 * maturity, sorted by days to maturity. Contracts that are not available or have no price are left
 * out, never drawn as 0.
 */
export function priceCurvePointsOf(market: Market): PriceCurvePoint[] {
  const points: PriceCurvePoint[] = [];
  for (const contract of market.contracts) {
    const days = contract.daysToMaturity as number | null;
    const price = contract.last;
    if (!isAvailable(contract) || days === null || price === null) continue;
    if (!Number.isFinite(days) || !Number.isFinite(price)) continue;
    points.push({ symbol: contract.symbol, days, price });
  }
  // A stable sort keeps the published order for contracts with the same days.
  return points.sort((a, b) => a.days - b.days);
}

/** The market's published spot, or `null` when it is not a finite number. */
function spotOf(market: Market): number | null {
  const spot = market.spot.last as number | null;
  return typeof spot === 'number' && Number.isFinite(spot) ? spot : null;
}

/** The dashed horizontal reference line at the published spot. */
export type SpotLine = {
  value: number;
  /** e.g. "Spot 50.8367". */
  text: string;
  /** The line's screen y, always inside the plot. */
  y: number;
  /**
   * Whether the label sits above the line; it goes below when the line is too close to the top of
   * the plot for the text to fit above it.
   */
  labelAbove: boolean;
};

export type PriceCurveLayout = Omit<TermLayout<PriceCurvePoint>, 'yOf'> & {
  /** `null` with no points or no published spot. */
  spot: SpotLine | null;
};

/**
 * Places the price curve's points in a `width` × `height` box, as the yield curve places its own:
 * maturity left to right, price bottom to top. The y range also covers the published spot, so its
 * reference line is always on the chart. The y labels are the lowest and highest contract price in
 * `price_digits`.
 */
export function priceCurveLayout(
  market: Market,
  points: readonly PriceCurvePoint[],
  options: CurveLayoutOptions,
): PriceCurveLayout {
  const spot = spotOf(market);
  const { yOf, ...layout } = termLayoutOf(
    points,
    {
      valueOf: (point) => point.price,
      format: (value) => formatPrice(value, market.priceDigits),
      minSpan: (min, max) => Math.abs((min + max) / 2) * MIN_RELATIVE_Y_SPAN || MIN_RELATIVE_Y_SPAN,
      include: spot === null ? [] : [spot],
    },
    options,
  );
  if (yOf === null || spot === null) return { ...layout, spot: null };
  const y = yOf(spot);
  return {
    ...layout,
    spot: {
      value: spot,
      text: `Spot ${formatPrice(spot, market.priceDigits)}`,
      y: round2(y),
      labelAbove: y - layout.plot.top >= (options.labelGap ?? MIN_LABEL_GAP),
    },
  };
}

/** How many characters the widest y label has (the lowest or highest price); 0 with no points. */
export function widestPriceCurveLabel(market: Market, points: readonly PriceCurvePoint[]): number {
  if (points.length === 0) return 0;
  const prices = points.map((point) => point.price);
  return Math.max(
    formatPrice(Math.min(...prices), market.priceDigits).length,
    formatPrice(Math.max(...prices), market.priceDigits).length,
  );
}

function contractsText(count: number): string {
  return `${count} ${count === 1 ? 'contract' : 'contracts'}`;
}

/**
 * One sentence for VoiceOver, e.g. "USD/TRY futures price curve, 16 contracts, from 52.1200 at 30
 * days to 73.4000 at 486 days, lowest 52.1200, highest 73.4000, spot 50.8367."
 */
export function priceCurveAccessibilityLabel(market: Market, points: readonly PriceCurvePoint[]): string {
  const title = `${market.pair} futures price curve`;
  const spot = spotOf(market);
  const spotText = spot === null ? '' : `, spot ${formatPrice(spot, market.priceDigits)}`;
  if (points.length === 0) return `${title}: no contracts with a published price${spotText}.`;
  const sorted = [...points].sort((a, b) => a.days - b.days);
  const price = (value: number) => formatPrice(value, market.priceDigits);
  const at = (point: PriceCurvePoint) => `${price(point.price)} at ${formatDays(point.days)}`;
  const first = sorted[0] as PriceCurvePoint;
  if (sorted.length === 1) return `${title}, 1 contract, ${at(first)}${spotText}.`;
  const last = sorted[sorted.length - 1] as PriceCurvePoint;
  const prices = sorted.map((point) => point.price);
  return (
    `${title}, ${contractsText(sorted.length)}, from ${at(first)} to ${at(last)}, ` +
    `lowest ${price(Math.min(...prices))}, highest ${price(Math.max(...prices))}${spotText}.`
  );
}

/** The read-out line above the price curve for a selected contract, and what VoiceOver reads for it. */
export type PriceCurveReadout = { text: string; accessibilityLabel: string };

/**
 * The read-out for a selected point, from published values only, formatted as the board's rows
 * format them: "USDTRYZ2026 · 52.1200 · 30 days".
 */
export function priceCurveReadoutOf(market: Market, point: PriceCurvePoint): PriceCurveReadout {
  const priceText = formatPrice(point.price, market.priceDigits);
  const daysText = formatDays(point.days);
  return {
    text: `${point.symbol} · ${priceText} · ${daysText}`,
    accessibilityLabel: `${market.pair} ${point.symbol}: last price ${priceText}, ${daysText} to maturity`,
  };
}
