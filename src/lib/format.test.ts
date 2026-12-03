import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  formatDays,
  formatPercent,
  formatPrice,
  formatSignedPercent,
  formatTimestamp,
  MISSING,
} from './format.ts';

test('adds an explicit sign to non-zero values', () => {
  assert.equal(formatSignedPercent(1.5), '+1.50%');
  assert.equal(formatSignedPercent(-0.25), '-0.25%');
});

test('shows zero without a sign', () => {
  assert.equal(formatSignedPercent(0), '0.00%');
  assert.equal(formatSignedPercent(-0.001), '0.00%');
});

test('respects the requested number of fraction digits', () => {
  assert.equal(formatSignedPercent(42.123456, 1), '+42.1%');
  assert.equal(formatSignedPercent(3, 0), '+3%');
});

test('formats with the given locale', () => {
  assert.equal(formatSignedPercent(1234.5, 2, 'de-DE'), '+1.234,50%');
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
