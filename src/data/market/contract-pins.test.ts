import assert from 'node:assert/strict';
import { test } from 'node:test';

import { FUNDS_CACHE_KEY } from '../funds/cache.ts';
import { FUND_PINS_KEY } from '../funds/pins.ts';
import { CACHE_KEY, type KeyValueStorage } from './cache.ts';
import {
  CONTRACT_PINS_KEY,
  readPinnedContracts,
  samePin,
  savePinnedContracts,
  toggleContractPin,
  type ContractPin,
} from './contract-pins.ts';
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

const Z26: ContractPin = { market: 'USDTRY', symbol: 'USDTRYZ2026' };
const F27: ContractPin = { market: 'USDTRY', symbol: 'USDTRYF2027' };
const EUR: ContractPin = { market: 'EURTRY', symbol: 'EURTRYZ2026' };

test('uses its own versioned key, separate from the caches, the board preference and the fund pins', () => {
  assert.equal(CONTRACT_PINS_KEY, 'vade.contracts.pins.v1');
  for (const other of [CACHE_KEY, FUNDS_CACHE_KEY, MARKET_PREFERENCE_KEY, FUND_PINS_KEY]) {
    assert.notEqual(CONTRACT_PINS_KEY, other);
  }
});

test('no stored pins read as none', async () => {
  assert.deepEqual(await readPinnedContracts(new MemoryStorage()), []);
});

test('saved pins read back in order', async () => {
  const storage = new MemoryStorage();
  assert.equal(await savePinnedContracts(storage, [EUR, Z26, F27]), true);
  assert.deepEqual(await readPinnedContracts(storage), [EUR, Z26, F27]);
  assert.equal(
    storage.items.get(CONTRACT_PINS_KEY),
    '{"pins":[{"market":"EURTRY","symbol":"EURTRYZ2026"},{"market":"USDTRY","symbol":"USDTRYZ2026"},' +
      '{"market":"USDTRY","symbol":"USDTRYF2027"}]}',
  );
  assert.equal(await savePinnedContracts(storage, []), true);
  assert.deepEqual(await readPinnedContracts(storage), []);
});

test('saving leaves the fund pins alone', async () => {
  const storage = new MemoryStorage();
  storage.items.set(FUND_PINS_KEY, '{"codes":["AAL"]}');
  await savePinnedContracts(storage, [Z26]);
  assert.equal(storage.items.get(FUND_PINS_KEY), '{"codes":["AAL"]}');
});

test('each pair is stored and read once, first occurrence kept; extra fields are dropped', async () => {
  const storage = new MemoryStorage();
  assert.equal(
    await savePinnedContracts(storage, [Z26, EUR, { ...Z26 }, { market: '', symbol: 'X' }, { market: 'USDTRY', symbol: '' }]),
    true,
  );
  assert.deepEqual(JSON.parse(storage.items.get(CONTRACT_PINS_KEY) ?? ''), { pins: [Z26, EUR] });

  storage.items.set(
    CONTRACT_PINS_KEY,
    JSON.stringify({
      pins: [F27, { ...Z26, label: 'Dec 2026' }, F27, { market: '', symbol: '' }],
    }),
  );
  assert.deepEqual(await readPinnedContracts(storage), [F27, Z26]);
});

test('the same symbol in two markets is two pins', async () => {
  const storage = new MemoryStorage();
  const other = { market: 'EURTRY', symbol: Z26.symbol };
  await savePinnedContracts(storage, [Z26, other]);
  assert.deepEqual(await readPinnedContracts(storage), [Z26, other]);
});

test('a corrupt or wrongly shaped stored value reads as no pins, never throws', async () => {
  for (const stored of [
    'not json',
    '',
    '"USDTRYZ2026"',
    '42',
    'null',
    '[]',
    '[{"market":"USDTRY","symbol":"USDTRYZ2026"}]',
    '{}',
    '{"codes":["USDTRYZ2026"]}',
    '{"pins":"USDTRYZ2026"}',
    '{"pins":null}',
    '{"pins":{"0":{"market":"USDTRY","symbol":"USDTRYZ2026"}}}',
    '{"pins":["USDTRYZ2026"]}',
    '{"pins":[null]}',
    '{"pins":[[]]}',
    '{"pins":[{"market":"USDTRY"}]}',
    '{"pins":[{"symbol":"USDTRYZ2026"}]}',
    '{"pins":[{"market":"USDTRY","symbol":7}]}',
    '{"pins":[{"market":"USDTRY","symbol":"USDTRYZ2026"},{"market":1,"symbol":"X"}]}',
  ]) {
    const storage = new MemoryStorage();
    storage.items.set(CONTRACT_PINS_KEY, stored);
    assert.deepEqual(await readPinnedContracts(storage), [], `stored ${JSON.stringify(stored)}`);
  }
});

test('storage failures are reported, never thrown', async () => {
  assert.deepEqual(await readPinnedContracts(failingStorage), []);
  assert.equal(await savePinnedContracts(failingStorage, [Z26]), false);
});

test('toggling adds a pin last, removes a pinned one, and never repeats one', () => {
  const none: ContractPin[] = [];
  const one = toggleContractPin(none, Z26);
  assert.deepEqual(one, [Z26]);
  assert.deepEqual(none, [], 'the input is not changed');
  const two = toggleContractPin(one, EUR);
  assert.deepEqual(two, [Z26, EUR]);
  assert.deepEqual(toggleContractPin(two, { ...Z26 }), [EUR]);
  assert.deepEqual(toggleContractPin(toggleContractPin(two, Z26), Z26), [EUR, Z26]);
  // Same symbol, other market: a different pin.
  assert.deepEqual(toggleContractPin(one, { market: 'EURTRY', symbol: Z26.symbol }), [
    Z26,
    { market: 'EURTRY', symbol: Z26.symbol },
  ]);
  assert.deepEqual(toggleContractPin(two, { market: '', symbol: 'X' }), [Z26, EUR]);
  assert.deepEqual(toggleContractPin(two, { market: 'USDTRY', symbol: '' }), [Z26, EUR]);
});

test('samePin compares market and symbol', () => {
  assert.equal(samePin(Z26, { ...Z26 }), true);
  assert.equal(samePin(Z26, F27), false);
  assert.equal(samePin(Z26, { market: 'EURTRY', symbol: Z26.symbol }), false);
});
