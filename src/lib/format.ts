/**
 * Formatting helpers for published market values.
 *
 * Pure module: no React Native imports, so `node --test` can run it directly.
 * Values are shown as published; these helpers only format them, never recalculate.
 */

/** Shown wherever a value is missing or not a finite number. */
export const MISSING = '—';

/**
 * Formats a percentage that is already expressed in percent units (1.5 means 1.5%)
 * with an explicit sign, e.g. "+1.50%", "-0.25%", "0.00%".
 * Returns {@link MISSING} for null, undefined, NaN or infinite input.
 */
export function formatSignedPercent(
  value: number | null | undefined,
  fractionDigits = 2,
  locale = 'en-US',
): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return MISSING;
  const formatted = new Intl.NumberFormat(locale, {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
    signDisplay: 'exceptZero',
  }).format(value);
  return `${formatted}%`;
}

function isFiniteNumber(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Formats a price with exactly `priceDigits` fraction digits (a market's `price_digits`),
 * e.g. `formatPrice(52.12, 4)` → "52.1200", `formatPrice(5890.6127, 2)` → "5,890.61".
 * Returns {@link MISSING} for null, undefined, NaN or infinite input.
 */
export function formatPrice(
  value: number | null | undefined,
  priceDigits: number,
  locale = 'en-US',
): string {
  if (!isFiniteNumber(value)) return MISSING;
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: priceDigits,
    maximumFractionDigits: priceDigits,
  }).format(value);
}

/**
 * Formats a percentage already in percent units without a forced sign, e.g. "35.44%".
 * Use for levels such as yields; use {@link formatSignedPercent} for changes.
 * Returns {@link MISSING} for null, undefined, NaN or infinite input.
 */
export function formatPercent(
  value: number | null | undefined,
  fractionDigits = 2,
  locale = 'en-US',
): string {
  if (!isFiniteNumber(value)) return MISSING;
  const formatted = new Intl.NumberFormat(locale, {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(value);
  return `${formatted}%`;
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
