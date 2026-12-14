/**
 * Formatting helpers for published market values.
 *
 * Pure module: no React Native imports, so `node --test` can run it directly.
 * Values are shown as published; these helpers only format them, never recalculate.
 * Numbers use the separators set in `separators.ts` (the device's), unless `separators` is given.
 */

import { localizeNumber, numberSeparators, type NumberSeparators } from './separators.ts';

/** Shown wherever a value is missing or not a finite number. */
export const MISSING = '—';

/** One `en-US` formatter per fraction digit count, built on first use: a list renders hundreds of numbers. */
const fixedDigitsFormats = new Map<number, Intl.NumberFormat>();

/**
 * The shared `Intl.NumberFormat('en-US')` that writes exactly `digits` fraction digits (`.` for
 * decimals, `,` for grouping; {@link localizeNumber} swaps them afterwards). Building a formatter
 * costs far more than using one, so each digit count is built once and reused. A digit count
 * `Intl` rejects throws its `RangeError` on every call, as a fresh formatter would.
 */
export function fixedDigitsFormat(digits: number): Intl.NumberFormat {
  let format = fixedDigitsFormats.get(digits);
  if (format === undefined) {
    format = new Intl.NumberFormat('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
    fixedDigitsFormats.set(digits, format);
  }
  return format;
}

/**
 * Formats a percentage that is already expressed in percent units (1.5 means 1.5%)
 * with an explicit sign, e.g. "+1.50%", "-0.25%", "0.00%" (with `,` as decimal separator "+1,50%").
 * Returns {@link MISSING} for null, undefined, NaN or infinite input.
 */
export function formatSignedPercent(
  value: number | null | undefined,
  fractionDigits = 2,
  separators: NumberSeparators = numberSeparators(),
): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return MISSING;
  // The sign is written here rather than with `signDisplay`, which Hermes on iOS ignores.
  const formatted = fixedDigitsFormat(fractionDigits).format(Math.abs(value));
  const sign = !/[1-9]/.test(formatted) ? '' : value > 0 ? '+' : '-';
  return `${sign}${localizeNumber(formatted, separators)}%`;
}

function isFiniteNumber(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Formats a price with exactly `priceDigits` fraction digits (a market's `price_digits`),
 * e.g. `formatPrice(52.12, 4)` → "52.1200", `formatPrice(5890.6127, 2)` → "5,890.61" (or "5.890,61"
 * with `,` as decimal separator and `.` for grouping).
 * Returns {@link MISSING} for null, undefined, NaN or infinite input.
 */
export function formatPrice(
  value: number | null | undefined,
  priceDigits: number,
  separators: NumberSeparators = numberSeparators(),
): string {
  if (!isFiniteNumber(value)) return MISSING;
  const formatted = fixedDigitsFormat(priceDigits).format(value);
  return localizeNumber(formatted, separators);
}

/**
 * Formats a percentage already in percent units without a forced sign, e.g. "35.44%".
 * Use for levels such as yields; use {@link formatSignedPercent} for changes.
 * Returns {@link MISSING} for null, undefined, NaN or infinite input.
 */
export function formatPercent(
  value: number | null | undefined,
  fractionDigits = 2,
  separators: NumberSeparators = numberSeparators(),
): string {
  if (!isFiniteNumber(value)) return MISSING;
  const formatted = fixedDigitsFormat(fractionDigits).format(value);
  return `${localizeNumber(formatted, separators)}%`;
}

/**
 * A published number with every digit it was published with, grouped by thousands, e.g.
 * `1097694261.28` → "1,097,694,261.28" and `3.807574` → "3.807574". Never rounds: the digits come
 * from the number's shortest round-trip form. A number JavaScript writes with an exponent (below
 * 1e-6 or from 1e21) is returned in that form. {@link MISSING} for null or a non-finite number.
 * Written with `separators`, e.g. "1.097.694.261,28" and "3,807574" with `,` as decimal separator.
 */
export function formatPublishedNumber(
  value: number | null | undefined,
  separators: NumberSeparators = numberSeparators(),
): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return MISSING;
  const text = String(value);
  if (text.includes('e')) return localizeNumber(text, separators);
  const negative = text.startsWith('-');
  const [whole = '', fraction] = (negative ? text.slice(1) : text).split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return localizeNumber(`${negative ? '-' : ''}${grouped}${fraction === undefined ? '' : `.${fraction}`}`, separators);
}

/** "1 day", "30 days". Returns {@link MISSING} for null or non-finite input. */
export function formatDays(value: number | null | undefined): string {
  if (!isFiniteNumber(value)) return MISSING;
  return `${value} ${value === 1 ? 'day' : 'days'}`;
}

const TIMESTAMP = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

/**
 * Shows an ISO 8601 timestamp in the offset it was published with, so the text does not depend
 * on the device's time zone: "2026-12-02T07:42:47+03:00" → "2026-12-02 07:42 (UTC+03:00)".
 * Anything that is not such a timestamp is returned unchanged; null gives {@link MISSING}.
 */
export function formatTimestamp(value: string | null | undefined): string {
  if (typeof value !== 'string' || value === '') return MISSING;
  const match = TIMESTAMP.exec(value);
  if (match === null) return value;
  const [, date, time, offset] = match;
  return `${date} ${time} (UTC${offset === 'Z' ? '' : offset})`;
}
