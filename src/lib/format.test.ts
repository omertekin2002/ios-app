import assert from 'node:assert/strict';
import { test } from 'node:test';

import { formatSignedPercent, MISSING } from './format.ts';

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
