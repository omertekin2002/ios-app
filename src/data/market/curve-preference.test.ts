import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CACHE_KEY, type KeyValueStorage } from './cache.ts';
import {
  CURVE_PREFERENCE_KEY,
  DEFAULT_CURVE,
  readPreferredCurve,
  savePreferredCurve,
} from './curve-preference.ts';
import { MARKET_PREFERENCE_KEY } from './preference.ts';

class MemoryStorage implements KeyValueStorage {
  readonly items = new Map<string, string>();
  async getItem(key: string): Promise<string | null> {
    return this.items.get(key) ?? null;
  }
  async setItem(key: string, value: string): Promise<void> {
    this.items.set(key, value);
  }
}

const failingStorage: KeyValueStorage = {
  async getItem() {
    throw new Error('disk error');
  },
  async setItem() {
    throw new Error('disk error');
  },
};

test('uses its own versioned key, separate from the market cache and the market choice', () => {
  assert.equal(CURVE_PREFERENCE_KEY, 'vade.board.curve.v1');
  assert.notEqual(CURVE_PREFERENCE_KEY, CACHE_KEY);
  assert.notEqual(CURVE_PREFERENCE_KEY, MARKET_PREFERENCE_KEY);
});

test('no stored choice reads as the yield curve', async () => {
  assert.equal(DEFAULT_CURVE, 'yield');
  assert.equal(await readPreferredCurve(new MemoryStorage()), 'yield');
});

test('a saved choice reads back', async () => {
  const storage = new MemoryStorage();
  assert.equal(await savePreferredCurve(storage, 'price'), true);
  assert.equal(storage.items.get(CURVE_PREFERENCE_KEY), '{"curve":"price"}');
  assert.equal(await readPreferredCurve(storage), 'price');
  assert.equal(await savePreferredCurve(storage, 'yield'), true);
  assert.equal(await readPreferredCurve(storage), 'yield');
});

test('a corrupt stored value reads as the yield curve, never throws', async () => {
  for (const stored of ['not json', '"price"', '42', 'null', '[]', '{}', '{"curve":7}', '{"curve":""}', '{"curve":"PRICE"}', '{"curve":"spot"}']) {
    const storage = new MemoryStorage();
    storage.items.set(CURVE_PREFERENCE_KEY, stored);
    assert.equal(await readPreferredCurve(storage), 'yield', `stored ${stored}`);
  }
});

test('storage failures are reported, never thrown', async () => {
  assert.equal(await readPreferredCurve(failingStorage), 'yield');
  assert.equal(await savePreferredCurve(failingStorage, 'price'), false);
});
