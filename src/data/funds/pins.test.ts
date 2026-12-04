import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CACHE_KEY, type KeyValueStorage } from '../market/cache.ts';
import { MARKET_PREFERENCE_KEY } from '../market/preference.ts';
import { FUNDS_CACHE_KEY } from './cache.ts';
import { FUND_PINS_KEY, readPinnedFunds, savePinnedFunds, togglePinnedCode } from './pins.ts';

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

test('uses its own versioned key, separate from the caches and the board preference', () => {
  assert.equal(FUND_PINS_KEY, 'vade.funds.pins.v1');
  for (const other of [CACHE_KEY, FUNDS_CACHE_KEY, MARKET_PREFERENCE_KEY]) assert.notEqual(FUND_PINS_KEY, other);
});

test('no stored pins read as none', async () => {
  assert.deepEqual(await readPinnedFunds(new MemoryStorage()), []);
});

test('saved pins read back in order', async () => {
  const storage = new MemoryStorage();
  assert.equal(await savePinnedFunds(storage, ['DHV', 'AAL', 'BPV']), true);
  assert.deepEqual(await readPinnedFunds(storage), ['DHV', 'AAL', 'BPV']);
  assert.equal(storage.items.get(FUND_PINS_KEY), '{"codes":["DHV","AAL","BPV"]}');
  assert.equal(await savePinnedFunds(storage, []), true);
  assert.deepEqual(await readPinnedFunds(storage), []);
});

test('each code is stored and read once, first occurrence kept', async () => {
  const storage = new MemoryStorage();
  assert.equal(await savePinnedFunds(storage, ['AAL', 'DHV', 'AAL', '']), true);
  assert.equal(storage.items.get(FUND_PINS_KEY), '{"codes":["AAL","DHV"]}');

  storage.items.set(FUND_PINS_KEY, '{"codes":["BPV","AAL","BPV",""]}');
  assert.deepEqual(await readPinnedFunds(storage), ['BPV', 'AAL']);
});

test('a corrupt or wrongly shaped stored value reads as no pins, never throws', async () => {
  for (const stored of [
    'not json',
    '',
    '"AAL"',
    '42',
    'null',
    '[]',
    '["AAL"]',
    '{}',
    '{"codes":"AAL"}',
    '{"codes":null}',
    '{"codes":{"0":"AAL"}}',
    '{"codes":["AAL",7]}',
    '{"codes":[null]}',
  ]) {
    const storage = new MemoryStorage();
    storage.items.set(FUND_PINS_KEY, stored);
    assert.deepEqual(await readPinnedFunds(storage), [], `stored ${JSON.stringify(stored)}`);
  }
});

test('storage failures are reported, never thrown', async () => {
  assert.deepEqual(await readPinnedFunds(failingStorage), []);
  assert.equal(await savePinnedFunds(failingStorage, ['AAL']), false);
});

test('toggling adds a code last, removes a pinned one, and never repeats one', () => {
  const none: string[] = [];
  const one = togglePinnedCode(none, 'AAL');
  assert.deepEqual(one, ['AAL']);
  assert.deepEqual(none, [], 'the input is not changed');
  const two = togglePinnedCode(one, 'DHV');
  assert.deepEqual(two, ['AAL', 'DHV']);
  assert.deepEqual(togglePinnedCode(two, 'AAL'), ['DHV']);
  assert.deepEqual(togglePinnedCode(togglePinnedCode(two, 'AAL'), 'AAL'), ['DHV', 'AAL']);
  assert.deepEqual(togglePinnedCode(two, ''), ['AAL', 'DHV']);
});
