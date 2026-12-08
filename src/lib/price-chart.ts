/**
 * A fund's price history chart on its detail screen: where each published daily price goes on
 * screen, the labels, and the sentence screen readers speak for it.
 *
 * Pure module: no React Native imports, so `node --test` can run it directly.
 * Prices are read as published, never recalculated: the chart only places them on screen. The
 * lowest and highest labels are picked from the published prices; no return or change is computed.
 * A contract's yield history (`contract-history.ts`) uses the same layout with percentage labels.
 */

import type { PricePoint } from '../data/funds/schema.ts';
import { formatPublishedNumber } from './fund-detail.ts';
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

/** Shown instead of the chart when a fund has fewer than two published prices. */
export const NOT_ENOUGH_PRICES = 'Not enough published prices to draw a chart.';

/**
 * The smallest y span drawn, as a share of the price: a series that moves less than 1% is drawn in
 * the middle of a 1% range, so tiny moves of a money market fund don't fill the whole chart.
 */
export const MIN_RELATIVE_Y_SPAN = 0.01;

export type PriceChartOptions = {
  width: number;
  height: number;
  padding: number | Padding;
  /**
   * How far apart (in screen units) the two y labels' centres must be so their text can't overlap:
   * {@link MIN_LABEL_GAP} when absent, more for labels drawn larger at a bigger text size.
   */
  labelGap?: number;
  /**
   * How a y label writes a value: every published digit ({@link formatPublishedNumber}) when absent,
   * e.g. a percentage for a contract's yield history.
   */
  format?: (value: number) => string;
};

/** A published price placed on screen, with its index in the fund's series. */
export type PlacedPrice = { index: number; date: string; price: number; x: number; y: number };

/** A y-axis label: a published value, its text (every published digit by default), and where it goes. */
export type PriceLabel = { value: number; text: string; y: number };

/** An x-axis label: a published date, its text (e.g. "5 Jun 2026"), and where it goes. */
export type DateLabel = { date: string; text: string; x: number };

export type PriceChartLayout = {
  /** Every published price in date order; a missing price has no point. */
  points: PlacedPrice[];
  /**
   * SVG path through the points (`M x y L x y …`), lifted at every missing price: the point after a
   * gap starts a new `M`, so no line crosses the gap. Empty with no published prices.
   */
  path: string;
  /** Points with no published neighbour on either side, which the path alone wouldn't show. */
  isolated: PlacedPrice[];
  /** The y-axis range drawn, with headroom and rounded to ticks; `null` with no published prices. */
  yDomain: { min: number; max: number } | null;
  /** Round values across `yDomain` for grid lines, with their screen y. */
  yTicks: Tick[];
  /** The published highest and lowest price (one label when they are equal), highest first. */
  yLabels: PriceLabel[];
  /** The first and last date with a published price (one when they are the same day). */
  xLabels: DateLabel[];
  /** The plotting area inside the padding. */
  plot: PlotArea;
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * A published `YYYY-MM-DD` date as "5 Jun 2026", read from the text (no time zone involved).
 * Anything else is returned unchanged.
 */
export function formatChartDate(date: string): string {
  const match = ISO_DATE.exec(date);
  if (match === null) return date;
  const [, year, month, day] = match;
  const name = MONTHS[Number(month) - 1];
  return name === undefined ? date : `${Number(day)} ${name} ${year}`;
}

type Published = { index: number; date: string; price: number };

/** The series' published prices, with their index in the series, in date order. */
function publishedOf(series: readonly PricePoint[]): Published[] {
  const published: Published[] = [];
  series.forEach((point, index) => {
    if (point.price !== null && Number.isFinite(point.price)) published.push({ index, date: point.date, price: point.price });
  });
  return published;
}

/** Whether the series has enough published prices (two) to draw a line. */
export function hasEnoughPrices(series: readonly PricePoint[]): boolean {
  return publishedOf(series).length >= 2;
}

/**
 * How many characters the widest y label has (the lowest or highest price with every published
 * digit, or as `format` writes it), so the chart can leave room for it; 0 with no published prices.
 */
export function widestPriceLabel(
  series: readonly PricePoint[],
  format: (value: number) => string = formatPublishedNumber,
): number {
  const published = publishedOf(series);
  if (published.length === 0) return 0;
  const { lowest, highest } = extremesOf(published);
  return Math.max(format(lowest.price).length, format(highest.price).length);
}

/** The first lowest and the first highest published price (the earliest when one repeats). */
function extremesOf(published: readonly Published[]): { lowest: Published; highest: Published } {
  let lowest = published[0] as Published;
  let highest = lowest;
  for (const point of published) {
    if (point.price < lowest.price) lowest = point;
    if (point.price > highest.price) highest = point;
  }
  return { lowest, highest };
}

/**
 * Places the series in a `width` × `height` box: trading days run left to right, evenly spaced,
 * from the first to the last published price (missing prices before the first or after the last
 * are left out of the range); price runs bottom to top over a padded range with round grid values.
 * A missing price inside the range keeps its slot but gets no point, and the line breaks there.
 */
export function priceChartLayout(series: readonly PricePoint[], options: PriceChartOptions): PriceChartLayout {
  const plot = plotAreaOf(options.width, options.height, options.padding);
  const format = options.format ?? formatPublishedNumber;
  const published = publishedOf(series);
  if (published.length === 0) {
    return { points: [], path: '', isolated: [], yDomain: null, yTicks: [], yLabels: [], xLabels: [], plot };
  }

  const { lowest, highest } = extremesOf(published);
  const minSpan = Math.abs((lowest.price + highest.price) / 2) * MIN_RELATIVE_Y_SPAN || MIN_RELATIVE_Y_SPAN;
  const domain = yDomainOf(lowest.price, highest.price, minSpan);
  const yOf = yScale(domain, plot);

  const firstIndex = (published[0] as Published).index;
  const lastIndex = (published[published.length - 1] as Published).index;
  const xOf = (index: number) =>
    round2(
      lastIndex === firstIndex
        ? plot.left + plot.width / 2
        : plot.left + ((index - firstIndex) / (lastIndex - firstIndex)) * plot.width,
    );

  const points: PlacedPrice[] = published.map((point) => ({ ...point, x: xOf(point.index), y: yOf(point.price) }));
  const commands: string[] = [];
  const isolated: PlacedPrice[] = [];
  points.forEach((point, i) => {
    const previous = points[i - 1];
    const next = points[i + 1];
    const joinsPrevious = previous !== undefined && previous.index === point.index - 1;
    const joinsNext = next !== undefined && next.index === point.index + 1;
    commands.push(`${joinsPrevious ? 'L' : 'M'}${point.x} ${point.y}`);
    if (!joinsPrevious && !joinsNext) isolated.push(point);
  });

  let yLabels: PriceLabel[];
  if (lowest.price === highest.price) {
    yLabels = [{ value: highest.price, text: format(highest.price), y: yOf(highest.price) }];
  } else {
    const [upper, lower] = separate(
      yOf(highest.price),
      yOf(lowest.price),
      plot.top,
      plot.top + plot.height,
      options.labelGap ?? MIN_LABEL_GAP,
    );
    yLabels = [
      { value: highest.price, text: format(highest.price), y: round2(upper) },
      { value: lowest.price, text: format(lowest.price), y: round2(lower) },
    ];
  }

  const first = published[0] as Published;
  const last = published[published.length - 1] as Published;
  const xLabels: DateLabel[] = [{ date: first.date, text: formatChartDate(first.date), x: xOf(first.index) }];
  if (last.index !== first.index) xLabels.push({ date: last.date, text: formatChartDate(last.date), x: xOf(last.index) });

  return {
    points,
    path: commands.join(' '),
    isolated,
    yDomain: { min: domain.min, max: domain.max },
    yTicks: yTicksOf(domain, yOf),
    yLabels,
    xLabels,
    plot,
  };
}

function daysText(count: number): string {
  return `${count} trading ${count === 1 ? 'day' : 'days'}`;
}

/**
 * One sentence for VoiceOver, e.g. "Price history, 129 trading days from 5 Jun 2026 to 4 Dec 2026:
 * lowest 3.21 on 9 Jun 2026, highest 3.80 on 4 Dec 2026." When prices are missing inside the range,
 * it says how many were published over how many trading days.
 */
export function priceChartAccessibilityLabel(series: readonly PricePoint[]): string {
  const published = publishedOf(series);
  if (published.length === 0) return 'Price history: no published prices.';
  const at = (point: Published) => `${formatPublishedNumber(point.price)} on ${formatChartDate(point.date)}`;
  const first = published[0] as Published;
  if (published.length === 1) return `Price history, 1 trading day: ${at(first)}.`;

  const last = published[published.length - 1] as Published;
  const span = last.index - first.index + 1;
  const days =
    span === published.length ? daysText(span) : `${published.length} published prices over ${daysText(span)}`;
  const range = `from ${formatChartDate(first.date)} to ${formatChartDate(last.date)}`;
  const { lowest, highest } = extremesOf(published);
  const values =
    lowest.price === highest.price
      ? `every published price ${formatPublishedNumber(lowest.price)}`
      : `lowest ${at(lowest)}, highest ${at(highest)}`;
  return `Price history, ${days} ${range}: ${values}.`;
}

/** The read-out line above the price chart for a selected day, and what VoiceOver reads for it. */
export type PriceReadout = { text: string; accessibilityLabel: string };

/** Shown in the read-out line while no day on the chart is selected. */
export const PRICE_READOUT_HINT = 'Tap the chart to read a price';

/** VoiceOver's hint for the price chart, which a swipe up or down steps through day by day. */
export const PRICE_STEP_HINT = 'Swipe up or down to read each day';

/**
 * The read-out for a selected day, from published values only: its date as the chart's labels show
 * it and its price with every published digit, e.g. "4 Dec 2026 · 3.801234".
 */
export function priceReadoutOf(point: { date: string; price: number }): PriceReadout {
  const date = formatChartDate(point.date);
  const price = formatPublishedNumber(point.price);
  return { text: `${date} · ${price}`, accessibilityLabel: `Price on ${date}: ${price}` };
}
