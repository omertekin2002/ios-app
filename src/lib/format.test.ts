import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  fixedDigitsFormat,
  formatDays,
  formatPercent,
  formatPrice,
  formatPublishedNumber,
  formatSignedPercent,
  formatTimestamp,
  MISSING,
} from './format.ts';
import { DEFAULT_SEPARATORS, localizeNumber, setNumberSeparators, type NumberSeparators } from './separators.ts';

/** `,` for decimals and `.` for grouping, as a device set to a Turkish region writes numbers. */
const TR = { decimal: ',', grouping: '.' };

test('adds an explicit sign to non-zero values', () => {
  assert.equal(formatSignedPercent(1.5), '+1.50%');
  assert.equal(formatSignedPercent(-0.25), '-0.25%');
});

test('shows zero without a sign', () => {
  assert.equal(formatSignedPercent(0), '0.00%');
  assert.equal(formatSignedPercent(-0), '0.00%');
  assert.equal(formatSignedPercent(-0.001), '0.00%');
  assert.equal(formatSignedPercent(0.004), '0.00%');
  assert.equal(formatSignedPercent(0.005), '+0.01%');
  assert.equal(formatSignedPercent(-0.005), '-0.01%');
  assert.equal(formatSignedPercent(-1234.5), '-1,234.50%');
});

test('respects the requested number of fraction digits', () => {
  assert.equal(formatSignedPercent(42.123456, 1), '+42.1%');
  assert.equal(formatSignedPercent(3, 0), '+3%');
});

test('formats with the given separators', () => {
  assert.equal(formatSignedPercent(1234.5, 2, TR), '+1.234,50%');
  assert.equal(formatSignedPercent(1.5, 2, TR), '+1,50%');
  assert.equal(formatSignedPercent(-0.1415280514809493, 2, TR), '-0,14%');
  assert.equal(formatSignedPercent(0, 2, TR), '0,00%');
  assert.equal(formatSignedPercent(3, 0, TR), '+3%');
  assert.equal(formatPrice(5890.61268744239, 2, TR), '5.890,61');
  assert.equal(formatPrice(50.83667, 4, TR), '50,8367');
  assert.equal(formatPrice(-1234.567, 2, TR), '-1.234,57');
  assert.equal(formatPrice(0, 2, TR), '0,00');
  assert.equal(formatPrice(1234567.891234, 6, TR), '1.234.567,891234');
  assert.equal(formatPercent(35.43543236628539, 2, TR), '35,44%');
  assert.equal(formatPercent(-2.5, 2, TR), '-2,50%');
  assert.equal(formatPercent(0, 2, TR), '0,00%');
  assert.equal(formatPercent(1234.5, 1, TR), '1.234,5%');
  for (const value of [null, undefined, Number.NaN, Number.NEGATIVE_INFINITY]) {
    assert.equal(formatSignedPercent(value, 2, TR), MISSING);
    assert.equal(formatPrice(value, 2, TR), MISSING);
    assert.equal(formatPercent(value, 2, TR), MISSING);
  }
});

test('uses the separators set for the device when none are given', () => {
  setNumberSeparators(TR);
  try {
    assert.equal(formatPrice(5890.61268744239, 2), '5.890,61');
    assert.equal(formatPercent(35.43543236628539), '35,44%');
    assert.equal(formatSignedPercent(1.5), '+1,50%');
    // Days and timestamps are not numbers to localize.
    assert.equal(formatDays(30), '30 days');
    assert.equal(formatTimestamp('2026-12-02T07:42:47.120+03:00'), '2026-12-02 07:42 (UTC+03:00)');
  } finally {
    setNumberSeparators(DEFAULT_SEPARATORS);
  }
  assert.equal(formatPrice(5890.61268744239, 2), '5,890.61');
});

test('returns the missing marker for absent or non-finite values', () => {
  for (const value of [null, undefined, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(formatSignedPercent(value), MISSING);
  }
});

test('formats prices with the market price_digits', () => {
  assert.equal(formatPrice(52.12, 4), '52.1200');
  assert.equal(formatPrice(50.83667, 4), '50.8367');
  assert.equal(formatPrice(5890.61268744239, 2), '5,890.61');
  assert.equal(formatPrice(73.4, 2), '73.40');
});

test('formats negative prices and changes', () => {
  assert.equal(formatPrice(-0.034, 4), '-0.0340');
  assert.equal(formatPrice(-1234.567, 2), '-1,234.57');
  assert.equal(formatSignedPercent(-0.1415280514809493), '-0.14%');
  assert.equal(formatPercent(-2.5), '-2.50%');
});

test('formats percent levels without a forced sign', () => {
  assert.equal(formatPercent(35.43543236628539), '35.44%');
  assert.equal(formatPercent(0), '0.00%');
  assert.equal(formatPercent(31.7, 1), '31.7%');
});

test('formats days to maturity', () => {
  assert.equal(formatDays(30), '30 days');
  assert.equal(formatDays(1), '1 day');
  assert.equal(formatDays(0), '0 days');
});

test('shows the missing marker for null in every formatter', () => {
  for (const value of [null, undefined, Number.NaN]) {
    assert.equal(formatPrice(value, 4), MISSING);
    assert.equal(formatPrice(value, 2), MISSING);
    assert.equal(formatPercent(value), MISSING);
    assert.equal(formatDays(value), MISSING);
  }
  assert.equal(formatTimestamp(null), MISSING);
});

test('shows timestamps in their published offset', () => {
  assert.equal(formatTimestamp('2026-12-02T07:42:47+03:00'), '2026-12-02 07:42 (UTC+03:00)');
  assert.equal(formatTimestamp('2026-12-02T04:42:47.120Z'), '2026-12-02 04:42 (UTC)');
  assert.equal(formatTimestamp('2026-12-02T07:42+03:00'), '2026-12-02 07:42 (UTC+03:00)');
  assert.equal(formatTimestamp('yesterday'), 'yesterday');
});

// The shared formatters: built once per digit count, and writing exactly what a fresh one writes.

/** What the formatters wrote before they shared `Intl.NumberFormat`s: a fresh one per call. */
function freshFixed(value: number, digits: number): string {
  return new Intl.NumberFormat('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
}

function referenceSignedPercent(value: number | null, digits: number, separators: NumberSeparators): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return MISSING;
  const formatted = freshFixed(Math.abs(value), digits);
  const sign = !/[1-9]/.test(formatted) ? '' : value > 0 ? '+' : '-';
  return `${sign}${localizeNumber(formatted, separators)}%`;
}

const VALUES = [
  0, -0, 1, -1, 0.004, 0.005, -0.005, 0.0049999, 1.5, -0.25, 3.803447, 50.83667, 5890.61268744239, -1234.567,
  1234567.891234, 104.41, -22.4792, 0.1 + 0.2, 1e-7, -1e-7, 123456789012.345, 2.675, 1.005, 999.995, -999.995,
];

test('each digit count gets one shared formatter', () => {
  assert.strictEqual(fixedDigitsFormat(2), fixedDigitsFormat(2));
  assert.strictEqual(fixedDigitsFormat(4), fixedDigitsFormat(4));
  assert.notStrictEqual(fixedDigitsFormat(2), fixedDigitsFormat(4));
  assert.equal(fixedDigitsFormat(2).format(1234.5), '1,234.50');
  assert.equal(fixedDigitsFormat(0).format(2.5), '3');
  assert.deepEqual(fixedDigitsFormat(3).resolvedOptions().minimumFractionDigits, 3);
  assert.deepEqual(fixedDigitsFormat(3).resolvedOptions().maximumFractionDigits, 3);
});

test('the shared formatters write exactly what a fresh formatter wrote, with either separators', () => {
  for (const separators of [DEFAULT_SEPARATORS, TR, { decimal: '\u066b', grouping: '\u066c' }]) {
    for (const digits of [0, 1, 2, 3, 4, 6]) {
      for (const value of VALUES) {
        const label = `${value} ${digits} ${separators.decimal}`;
        assert.equal(formatPrice(value, digits, separators), localizeNumber(freshFixed(value, digits), separators), label);
        assert.equal(formatPercent(value, digits, separators), `${localizeNumber(freshFixed(value, digits), separators)}%`, label);
        assert.equal(formatSignedPercent(value, digits, separators), referenceSignedPercent(value, digits, separators), label);
      }
    }
  }
});

test('switching the separators back and forth never reuses text written for the others', () => {
  assert.equal(formatPrice(5890.61268744239, 2), '5,890.61');
  setNumberSeparators(TR);
  try {
    assert.equal(formatPrice(5890.61268744239, 2), '5.890,61');
    assert.equal(formatSignedPercent(-1234.5), '-1.234,50%');
  } finally {
    setNumberSeparators(DEFAULT_SEPARATORS);
  }
  assert.equal(formatPrice(5890.61268744239, 2), '5,890.61');
  assert.equal(formatSignedPercent(-1234.5), '-1,234.50%');
  assert.equal(formatPercent(35.43543236628539, 2, TR), '35,44%');
  assert.equal(formatPercent(35.43543236628539), '35.44%');
});

test('a digit count Intl rejects throws every time, as a fresh formatter did', () => {
  for (let i = 0; i < 2; i++) {
    assert.throws(() => formatPrice(1, -1), RangeError);
    assert.throws(() => formatPercent(1, 101), RangeError);
  }
  // Missing values never reach the formatter.
  assert.equal(formatPrice(null, -1), MISSING);
});

test('formatPublishedNumber keeps every published digit and groups thousands', () => {
  assert.equal(formatPublishedNumber(1097694261.28), '1,097,694,261.28');
  assert.equal(formatPublishedNumber(16023622094.86), '16,023,622,094.86');
  assert.equal(formatPublishedNumber(3.807574), '3.807574');
  assert.equal(formatPublishedNumber(1.1821), '1.1821');
  assert.equal(formatPublishedNumber(0.11831), '0.11831');
  assert.equal(formatPublishedNumber(1000), '1,000');
  assert.equal(formatPublishedNumber(999), '999');
  assert.equal(formatPublishedNumber(0), '0');
  assert.equal(formatPublishedNumber(-1234567.5), '-1,234,567.5');
  assert.equal(formatPublishedNumber(1e-7), '1e-7');
  for (const missing of [null, undefined, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(formatPublishedNumber(missing), '—');
  }
});

test('formatPublishedNumber with `,` for decimals and `.` for grouping keeps every published digit', () => {
  assert.equal(formatPublishedNumber(1097694261.28, TR), '1.097.694.261,28');
  assert.equal(formatPublishedNumber(3.803447, TR), '3,803447');
  assert.equal(formatPublishedNumber(0.11831, TR), '0,11831');
  assert.equal(formatPublishedNumber(1000, TR), '1.000');
  assert.equal(formatPublishedNumber(999, TR), '999');
  assert.equal(formatPublishedNumber(0, TR), '0');
  assert.equal(formatPublishedNumber(-1234567.5, TR), '-1.234.567,5');
  assert.equal(formatPublishedNumber(1234.123456789012, TR), '1.234,123456789012');
  assert.equal(formatPublishedNumber(1e-7, TR), '1e-7');
  assert.equal(formatPublishedNumber(1.5e-7, TR), '1,5e-7');
  assert.equal(formatPublishedNumber(1.2345e21, TR), '1,2345e+21');
  for (const missing of [null, undefined, Number.NaN, Number.NEGATIVE_INFINITY]) {
    assert.equal(formatPublishedNumber(missing, TR), '—');
  }
});
