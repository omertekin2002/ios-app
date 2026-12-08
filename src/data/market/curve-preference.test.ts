import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CACHE_KEY, type KeyValueStorage } from './cache.ts';
import {
  CURVE_PREFERENCE_KEY,
  DEFAULT_CURVE,
  HISTORY_CURVE_PREFERENCE_KEY,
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

const KEYS = [CURVE_PREFERENCE_KEY, HISTORY_CURVE_PREFERENCE_KEY] as const;

test('the board and the history chart each use their own versioned key, separate from the market cache and the market choice', () => {
  assert.equal(CURVE_PREFERENCE_KEY, 'vade.board.curve.v1');
  assert.equal(HISTORY_CURVE_PREFERENCE_KEY, 'vade.history.curve.v1');
  assert.notEqual(CURVE_PREFERENCE_KEY, HISTORY_CURVE_PREFERENCE_KEY);
  for (const key of KEYS) {
    assert.notEqual(key, CACHE_KEY);
    assert.notEqual(key, MARKET_PREFERENCE_KEY);
  }
});

test('no stored choice reads as the yield curve', async () => {
  assert.equal(DEFAULT_CURVE, 'yield');
  for (const key of KEYS) assert.equal(await readPreferredCurve(new MemoryStorage(), key), 'yield');
});

test('a saved choice reads back, under its own key only', async () => {
  for (const key of KEYS) {
    const storage = new MemoryStorage();
    assert.equal(await savePreferredCurve(storage, key, 'price'), true);
    assert.equal(storage.items.get(key), '{"curve":"price"}');
    assert.deepEqual([...storage.items.keys()], [key]);
    assert.equal(await readPreferredCurve(storage, key), 'price');
    assert.equal(await savePreferredCurve(storage, key, 'yield'), true);
    assert.equal(await readPreferredCurve(storage, key), 'yield');
  }
});

test("one switch's choice never changes the other's", async () => {
  const storage = new MemoryStorage();
  await savePreferredCurve(storage, HISTORY_CURVE_PREFERENCE_KEY, 'price');
  assert.equal(await readPreferredCurve(storage, CURVE_PREFERENCE_KEY), 'yield');
  await savePreferredCurve(storage, CURVE_PREFERENCE_KEY, 'price');
  await savePreferredCurve(storage, HISTORY_CURVE_PREFERENCE_KEY, 'yield');
  assert.equal(await readPreferredCurve(storage, CURVE_PREFERENCE_KEY), 'price');
  assert.equal(await readPreferredCurve(storage, HISTORY_CURVE_PREFERENCE_KEY), 'yield');
});

test('a corrupt stored value reads as the yield curve, never throws', async () => {
  for (const key of KEYS) {
    for (const stored of ['not json', '"price"', '42', 'null', '[]', '{}', '{"curve":7}', '{"curve":""}', '{"curve":"PRICE"}', '{"curve":"spot"}']) {
      const storage = new MemoryStorage();
      storage.items.set(key, stored);
      assert.equal(await readPreferredCurve(storage, key), 'yield', `${key}: stored ${stored}`);
    }
  }
});

test('storage failures are reported, never thrown', async () => {
  for (const key of KEYS) {
    assert.equal(await readPreferredCurve(failingStorage, key), 'yield');
    assert.equal(await savePreferredCurve(failingStorage, key, 'price'), false);
  }
});
