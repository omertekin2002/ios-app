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
