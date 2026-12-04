import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CACHE_KEY, type KeyValueStorage } from './cache.ts';
import { MARKET_PREFERENCE_KEY, readPreferredMarket, savePreferredMarket } from './preference.ts';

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

test('uses its own versioned key, separate from the market cache', () => {
  assert.equal(MARKET_PREFERENCE_KEY, 'vade.board.market.v1');
  assert.notEqual(MARKET_PREFERENCE_KEY, CACHE_KEY);
});

test('no stored preference reads as null', async () => {
  assert.equal(await readPreferredMarket(new MemoryStorage()), null);
});

test('a saved market reads back', async () => {
  const storage = new MemoryStorage();
  assert.equal(await savePreferredMarket(storage, 'XAUTRY'), true);
  assert.equal(await readPreferredMarket(storage), 'XAUTRY');
  assert.equal(await savePreferredMarket(storage, 'EURTRY'), true);
  assert.equal(await readPreferredMarket(storage), 'EURTRY');
});

test('a corrupt stored value reads as null, never throws', async () => {
  for (const stored of ['not json', '"EURTRY"', '42', 'null', '[]', '{}', '{"market":7}', '{"market":""}']) {
    const storage = new MemoryStorage();
    storage.items.set(MARKET_PREFERENCE_KEY, stored);
    assert.equal(await readPreferredMarket(storage), null, `stored ${stored}`);
  }
});

test('storage failures are reported, never thrown', async () => {
  assert.equal(await readPreferredMarket(failingStorage), null);
  assert.equal(await savePreferredMarket(failingStorage, 'EURTRY'), false);
});
