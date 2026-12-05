import assert from 'node:assert/strict';
import { test } from 'node:test';

import { MIN_LABEL_GAP, separate } from './scale.ts';

test('labels already far enough apart are left where they are', () => {
  assert.deepEqual(separate(20, 60, 10, 130), [20, 60]);
  assert.deepEqual(separate(20, 41, 10, 130, 21), [20, 41]);
});

test('close labels are spread around their middle, by the default or a wider gap', () => {
  assert.deepEqual(separate(60, 64, 10, 130), [62 - MIN_LABEL_GAP / 2, 62 + MIN_LABEL_GAP / 2]);
  assert.deepEqual(separate(60, 64, 10, 130, 21), [51.5, 72.5]);
});

test('a wider gap near the top keeps the upper label at the top', () => {
  assert.deepEqual(separate(12, 14, 10, 130, 21), [10, 31]);
});

test('a wider gap near the bottom keeps the lower label at the bottom', () => {
  assert.deepEqual(separate(126, 128, 10, 130, 21), [109, 130]);
});
