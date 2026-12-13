/**
 * Text for the spot screen's "Past pace" section: futuresyield's published pace of a market's spot
 * over past windows (`spot_trend`), labelled as past pace and never as a forecast.
 *
 * Pure module: no React Native imports, so `node --test` can run it directly.
 * Values are shown as published: nothing is recalculated, and nothing is compared with a yield.
 * Numbers use the separators set in `separators.ts` (the device's), unless `separators` is given.
 */

import type { SpotPaceWindow, SpotTrend } from '../data/market/schema.ts';
import { formatPercent, formatPrice } from './format.ts';
import { formatChartDate } from './price-chart.ts';
import { numberSeparators, type NumberSeparators } from './separators.ts';

export const SPOT_PACE_HEADING = 'Past pace';

/** The line under the heading, so the pace never reads as advice. */
export const SPOT_PACE_NOTE = "futuresyield's published pace of the spot over past windows. Not a forecast.";

/** The `selection` futuresyield publishes when the headline is the fastest window it measured. */
export const FASTEST_SELECTION = 'highest_daily_factor';

/** Said under the headline when its `selection` is {@link FASTEST_SELECTION}. */
export const FASTEST_NOTE = 'The fastest of the windows futuresyield measured.';

/** A published yearly pace as the board writes annual yields, e.g. "26.18% / yr". */
export function paceRateText(annualizedPercent: number, separators: NumberSeparators = numberSeparators()): string {
  return `${formatPercent(annualizedPercent, 2, separators)} / yr`;
}

/**
 * A window's published `lookback_days`, e.g. "30-day lookback". futuresyield starts a window at the
 * last close on or before that many days back, so a weekend or holiday can stretch the measured span
 * (its published start date says by how much): the text names the lookback, never a duration.
 */
export function lookbackText(lookbackDays: number): string {
  return `${lookbackDays}-day lookback`;
}

/** The headline, e.g. "26.18% / yr over a 30-day lookback". */
export function spotPaceHeadline(trend: SpotTrend, separators: NumberSeparators = numberSeparators()): string {
  return `${paceRateText(trend.annualizedPercent, separators)} over a ${lookbackText(trend.lookbackDays)}`;
}

/**
 * {@link FASTEST_NOTE} when futuresyield chose the headline as its fastest window; `null` for any
 * other or missing `selection`, which the screen shows without a note.
 */
export function spotPaceSelectionNote(trend: Pick<SpotTrend, 'selection'>): string | null {
  return trend.selection === FASTEST_SELECTION ? FASTEST_NOTE : null;
}

/** The published start and end as VoiceOver reads them, e.g. "from 50.2368 on 11 Nov 2026 to 51.2062 on 11 Dec 2026". */
function spokenRange(window: SpotPaceWindow, priceDigits: number, separators: NumberSeparators): string {
  return (
    `from ${formatPrice(window.startSpot, priceDigits, separators)} on ${formatChartDate(window.startDate)} ` +
    `to ${formatPrice(window.endSpot, priceDigits, separators)} on ${formatChartDate(window.endDate)}`
  );
}

/**
 * What VoiceOver reads for the headline, its range and its note, e.g. "26.18% a year over a 30-day
 * lookback, from 50.2368 on 11 Nov 2026 to 51.2062 on 11 Dec 2026. The fastest of the windows
 * futuresyield measured."
 */
export function spotPaceHeadlineLabel(
  trend: SpotTrend,
  priceDigits: number,
  separators: NumberSeparators = numberSeparators(),
): string {
  const sentence =
    `${formatPercent(trend.annualizedPercent, 2, separators)} a year over a ${lookbackText(trend.lookbackDays)}, ` +
    `${spokenRange(trend, priceDigits, separators)}.`;
  const note = spotPaceSelectionNote(trend);
  return note === null ? sentence : `${sentence} ${note}`;
}

/** A window's first line, e.g. "365-day lookback · 20.19% / yr". */
export function spotPaceWindowTitle(window: SpotPaceWindow, separators: NumberSeparators = numberSeparators()): string {
  return `${lookbackText(window.lookbackDays)} · ${paceRateText(window.annualizedPercent, separators)}`;
}

/** No-break space: keeps a date, or a price and its arrow, on one line at large text sizes. */
const NO_BREAK = '\u00a0';

/**
 * A window's (or the headline's) second line: its published start and end, each date with the spot in
 * the market's `price_digits`, e.g. "11 Dec 2025 42.6046 → 11 Dec 2026 51.2062". Each date, and the start price
 * with the arrow, are joined by no-break spaces, so the line wraps only between them.
 */
export function spotPaceWindowRange(
  window: SpotPaceWindow,
  priceDigits: number,
  separators: NumberSeparators = numberSeparators(),
): string {
  const date = (text: string) => formatChartDate(text).replace(/ /g, NO_BREAK);
  const start = `${date(window.startDate)} ${formatPrice(window.startSpot, priceDigits, separators)}`;
  const end = `${date(window.endDate)} ${formatPrice(window.endSpot, priceDigits, separators)}`;
  return `${start}${NO_BREAK}→ ${end}`;
}

/**
 * What VoiceOver reads for one window row, e.g. "365-day lookback: 20.19% a year, from 42.6046 on
 * 11 Dec 2025 to 51.2062 on 11 Dec 2026."
 */
export function spotPaceWindowLabel(
  window: SpotPaceWindow,
  priceDigits: number,
  separators: NumberSeparators = numberSeparators(),
): string {
  return (
    `${lookbackText(window.lookbackDays)}: ${formatPercent(window.annualizedPercent, 2, separators)} a year, ` +
    `${spokenRange(window, priceDigits, separators)}.`
  );
}

/** The caption naming the published `source`, e.g. "Source: Daily close via borsapy FX history vs. current spot."; `null` with none. */
export function spotPaceSourceText(trend: Pick<SpotTrend, 'source'>): string | null {
  if (trend.source === null) return null;
  return /[.!?]$/.test(trend.source) ? `Source: ${trend.source}` : `Source: ${trend.source}.`;
}
