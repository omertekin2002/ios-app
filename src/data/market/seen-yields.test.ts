import assert from 'node:assert/strict';
import { test } from 'node:test';

import { FUNDS_CACHE_KEY } from '../funds/cache.ts';
import { FUND_PINS_KEY } from '../funds/pins.ts';
import { CACHE_KEY, type KeyValueStorage } from './cache.ts';
import { CONTRACT_PINS_KEY } from './contract-pins.ts';
import { CURVE_PREFERENCE_KEY, HISTORY_CURVE_PREFERENCE_KEY } from './curve-preference.ts';
import { MARKET_PREFERENCE_KEY } from './preference.ts';
import type { Contract } from './schema.ts';
import {
  parseSeenYields,
  readSeenYields,
  saveSeenMarket,
  SEEN_YIELDS_KEY,
  seenMarketIn,
  seenMarketOf,
  type SeenMarket,
} from './seen-yields.ts';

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

const USD: SeenMarket = { generatedAt: '2026-12-01T18:10:00+03:00', yields: { USDTRYZ2026: 35.12, USDTRYF2027: 33.1 } };
const EUR: SeenMarket = { generatedAt: '2026-12-01T18:10:00+03:00', yields: { EURTRYZ2026: 30.5 } };

function contract(symbol: string, annualizedYieldPercent: number | null): Pick<Contract, 'symbol' | 'annualizedYieldPercent'> {
  return { symbol, annualizedYieldPercent };
}

test('uses its own versioned key, separate from the caches, pins and preferences', () => {
  assert.equal(SEEN_YIELDS_KEY, 'vade.board.seen.v1');
  for (const other of [
    CACHE_KEY,
    FUNDS_CACHE_KEY,
    MARKET_PREFERENCE_KEY,
    FUND_PINS_KEY,
    CONTRACT_PINS_KEY,
    CURVE_PREFERENCE_KEY,
    HISTORY_CURVE_PREFERENCE_KEY,
  ]) {
    assert.notEqual(SEEN_YIELDS_KEY, other);
  }
});

test('nothing stored reads as nothing seen', async () => {
  assert.deepEqual(await readSeenYields(new MemoryStorage()), {});
  assert.deepEqual(parseSeenYields(null), {});
});

test('reads every stored market as saved', async () => {
  const storage = new MemoryStorage();
  storage.items.set(SEEN_YIELDS_KEY, JSON.stringify({ USDTRY: USD, EURTRY: EUR }));
  assert.deepEqual(await readSeenYields(storage), { USDTRY: USD, EURTRY: EUR });
});

test('a corrupt or wrong-shaped value reads as nothing seen', async () => {
  for (const text of ['', 'not json', '{', 'null', '42', '"USDTRY"', '[]', JSON.stringify([USD])]) {
    const storage = new MemoryStorage();
    storage.items.set(SEEN_YIELDS_KEY, text);
    assert.deepEqual(await readSeenYields(storage), {}, text);
    assert.deepEqual(parseSeenYields(text), {}, text);
  }
});

test('a wrong-shaped market entry reads as that market not seen; the others still read', () => {
  const wrong: unknown[] = [
    null,
    [],
    'x',
    {},
    { generatedAt: 1, yields: {} },
    { generatedAt: USD.generatedAt },
    { generatedAt: USD.generatedAt, yields: [] },
    { generatedAt: USD.generatedAt, yields: null },
    { generatedAt: USD.generatedAt, yields: { USDTRYZ2026: '35.12' } },
    { generatedAt: USD.generatedAt, yields: { USDTRYZ2026: null } },
  ];
  for (const entry of wrong) {
    assert.deepEqual(parseSeenYields(JSON.stringify({ USDTRY: entry, EURTRY: EUR })), { EURTRY: EUR }, JSON.stringify(entry));
  }
  // Extra fields are ignored.
  assert.deepEqual(parseSeenYields(JSON.stringify({ USDTRY: { ...USD, extra: true } })), { USDTRY: USD });
  // A `__proto__` key is skipped, never assigned.
  const parsed = parseSeenYields('{"__proto__":{"generatedAt":"x","yields":{}},"EURTRY":' + JSON.stringify(EUR) + '}');
  assert.deepEqual(Object.keys(parsed), ['EURTRY']);
  assert.equal(Object.getPrototypeOf(parsed), Object.prototype);
});

test('an unreadable store reads as nothing seen, and a refused write returns false', async () => {
  assert.deepEqual(await readSeenYields(failingStorage), {});
  assert.equal(await saveSeenMarket(failingStorage, 'USDTRY', USD), false);
  const refusing = new MemoryStorage();
  refusing.setItem = async () => {
    throw new Error('quota');
  };
  assert.equal(await saveSeenMarket(refusing, 'USDTRY', USD), false);
  assert.equal(refusing.items.size, 0);
});

test("a market's entry holds each published yield, as published, and leaves out contracts with none", () => {
  const entry = seenMarketOf(
    { contracts: [contract('A', 35.43543236628539), contract('B', null), contract('C', 0), contract('D', Number.NaN)] as Contract[] },
    '2026-12-01T18:10:00+03:00',
  );
  assert.deepEqual(entry, { generatedAt: '2026-12-01T18:10:00+03:00', yields: { A: 35.43543236628539, C: 0 } });
});

test('saving a market keeps the other markets and replaces its own entry', async () => {
  const storage = new MemoryStorage();
  assert.equal(await saveSeenMarket(storage, 'USDTRY', USD), true);
  assert.equal(await saveSeenMarket(storage, 'EURTRY', EUR), true);
  const newer: SeenMarket = { generatedAt: '2026-12-01T18:40:00+03:00', yields: { USDTRYZ2026: 35.44 } };
  assert.equal(await saveSeenMarket(storage, 'USDTRY', newer), true);
  assert.deepEqual(await readSeenYields(storage), { USDTRY: newer, EURTRY: EUR });
  assert.deepEqual(JSON.parse(storage.items.get(SEEN_YIELDS_KEY) ?? 'null'), { USDTRY: newer, EURTRY: EUR });
});

test('a corrupt stored value is overwritten by the next save', async () => {
  const storage = new MemoryStorage();
  storage.items.set(SEEN_YIELDS_KEY, 'not json');
  assert.equal(await saveSeenMarket(storage, 'USDTRY', USD), true);
  assert.deepEqual(await readSeenYields(storage), { USDTRY: USD });
  // A wrong-shaped entry of another market is dropped on save.
  storage.items.set(SEEN_YIELDS_KEY, JSON.stringify({ EURTRY: { yields: 1 }, USDTRY: USD }));
  assert.equal(await saveSeenMarket(storage, 'XAUTRY', EUR), true);
  assert.deepEqual(await readSeenYields(storage), { USDTRY: USD, XAUTRY: EUR });
});

test("a market's entry is looked up among the stored ones only, never an inherited property", () => {
  const seen = parseSeenYields(JSON.stringify({ USDTRY: USD }));
  assert.deepEqual(seenMarketIn(seen, 'USDTRY'), USD);
  assert.equal(seenMarketIn(seen, 'EURTRY'), null);
  for (const key of ['constructor', 'toString', 'hasOwnProperty', '__proto__']) {
    assert.equal(seenMarketIn(seen, key), null, key);
  }
  // A market really named `constructor` is found.
  assert.deepEqual(seenMarketIn(parseSeenYields(JSON.stringify({ constructor: EUR })), 'constructor'), EUR);
});

test('a published -0 keeps its sign through a save and a read', async () => {
  const storage = new MemoryStorage();
  const entry = seenMarketOf({ contracts: [contract('A', -0), contract('B', 0)] as Contract[] }, USD.generatedAt);
  assert.ok(Object.is(entry.yields['A'], -0));
  assert.equal(await saveSeenMarket(storage, 'USDTRY', entry), true);
  const read = await readSeenYields(storage);
  assert.ok(Object.is(read['USDTRY']?.yields['A'], -0));
  assert.ok(Object.is(read['USDTRY']?.yields['B'], 0));
  // Only that exact spelling reads as -0; any other string is still the wrong shape.
  assert.deepEqual(
    parseSeenYields(JSON.stringify({ USDTRY: { generatedAt: 'x', yields: { A: '-0.0' } } })),
    {},
  );
});
