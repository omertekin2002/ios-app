import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  ALERTS_KEY,
  readAlerts,
  removeContractAlert,
  saveAlerts,
  setContractAlert,
  type AlertState,
  type ContractAlert,
} from './alerts.ts';
import { CACHE_KEY, type KeyValueStorage } from './cache.ts';
import { CONTRACT_PINS_KEY } from './contract-pins.ts';
import { CURVE_PREFERENCE_KEY, HISTORY_CURVE_PREFERENCE_KEY } from './curve-preference.ts';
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

const STATE: AlertState = {
  side: 'past',
  sinceAt: '2026-12-02T11:20:00+03:00',
  lastCheckedAt: '2026-12-02T14:20:00+03:00',
  lastValue: 35.44,
  snapshotAt: '2026-12-02T14:21:00+03:00',
};

function alert(market: string, symbol: string, overrides: Partial<ContractAlert> = {}): ContractAlert {
  return { kind: 'contract-yield', market, symbol, direction: 'above', threshold: 35, state: null, ...overrides };
}

const Z26 = alert('USDTRY', 'USDTRYZ2026', { state: STATE });
const EUR = alert('EURTRY', 'EURTRYZ2026', { direction: 'below', threshold: 39.5 });

test('uses its own versioned key, separate from the cache, the preferences and the pins', () => {
  assert.equal(ALERTS_KEY, 'vade.alerts.v1');
  for (const other of [CACHE_KEY, CONTRACT_PINS_KEY, MARKET_PREFERENCE_KEY, CURVE_PREFERENCE_KEY, HISTORY_CURVE_PREFERENCE_KEY]) {
    assert.notEqual(ALERTS_KEY, other);
  }
});

test('no stored alerts read as none', async () => {
  assert.deepEqual(await readAlerts(new MemoryStorage()), []);
});

test('saved alerts and their state read back in order', async () => {
  const storage = new MemoryStorage();
  assert.equal(await saveAlerts(storage, [EUR, Z26]), true);
  assert.deepEqual(await readAlerts(storage), [EUR, Z26]);
  const changed: AlertState = {
    ...STATE,
    side: 'notPast',
    previousSideSince: '2026-12-02T11:20:00+03:00',
    previousSideUntil: '2026-12-02T14:20:00+03:00',
  };
  const withChange = { ...Z26, state: changed };
  assert.equal(await saveAlerts(storage, [withChange]), true);
  assert.deepEqual(await readAlerts(storage), [withChange]);
  assert.equal(await saveAlerts(storage, []), true);
  assert.deepEqual(await readAlerts(storage), []);
});

test('a repeated market + symbol is saved and read once, the first kept', async () => {
  const storage = new MemoryStorage();
  await saveAlerts(storage, [Z26, { ...Z26, threshold: 40 }, EUR]);
  assert.deepEqual(await readAlerts(storage), [Z26, EUR]);
  storage.items.set(ALERTS_KEY, JSON.stringify({ alerts: [EUR, { ...EUR, threshold: 1 }] }));
  assert.deepEqual(await readAlerts(storage), [EUR]);
});

test('a corrupt, unreadable or wrongly shaped value reads as no alerts', async () => {
  const storage = new MemoryStorage();
  const corrupt = [
    '{"alerts":',
    'null',
    '[]',
    '"alerts"',
    '{"alerts":"USDTRYZ2026"}',
    '{"alerts":[{"market":"USDTRY","symbol":"USDTRYZ2026"}]}',
    JSON.stringify({ alerts: [{ ...EUR, kind: 'spot' }] }),
    JSON.stringify({ alerts: [{ ...EUR, direction: 'sideways' }] }),
    JSON.stringify({ alerts: [{ ...EUR, threshold: '35' }] }),
    JSON.stringify({ alerts: [{ ...EUR, symbol: '' }] }),
    JSON.stringify({ alerts: [EUR, 7] }),
  ];
  for (const value of corrupt) {
    storage.items.set(ALERTS_KEY, value);
    assert.deepEqual(await readAlerts(storage), [], value);
  }
  assert.deepEqual(await readAlerts(failingStorage), []);
});

test('an unreadable saved state keeps the alert as not checked yet', async () => {
  const storage = new MemoryStorage();
  for (const state of [{ side: 'up' }, { ...STATE, lastValue: null }, { ...STATE, sinceAt: 'soon' }, 'past']) {
    storage.items.set(ALERTS_KEY, JSON.stringify({ alerts: [{ ...Z26, state }] }));
    assert.deepEqual(await readAlerts(storage), [{ ...Z26, state: null }]);
  }
  // Half a side change is dropped, the rest kept.
  storage.items.set(ALERTS_KEY, JSON.stringify({ alerts: [{ ...Z26, state: { ...STATE, previousSideUntil: STATE.sinceAt } }] }));
  assert.deepEqual(await readAlerts(storage), [Z26]);
});

test('a refused write is reported, not thrown', async () => {
  assert.equal(await saveAlerts(failingStorage, [Z26]), false);
});

test('setting an alert adds it last, or replaces the one on that contract in place', () => {
  const added = setContractAlert([Z26], { market: 'EURTRY', symbol: 'EURTRYZ2026', direction: 'below', threshold: 39.5 });
  assert.deepEqual(added, [Z26, EUR]);
  const replaced = setContractAlert(added, { market: 'USDTRY', symbol: 'USDTRYZ2026', direction: 'below', threshold: 30 });
  assert.deepEqual(replaced, [alert('USDTRY', 'USDTRYZ2026', { direction: 'below', threshold: 30 }), EUR]);
});

test('saving the same direction and threshold keeps the state; a change starts it again', () => {
  assert.deepEqual(setContractAlert([Z26], { market: 'USDTRY', symbol: 'USDTRYZ2026', direction: 'above', threshold: 35 }), [Z26]);
  assert.equal(setContractAlert([Z26], { market: 'USDTRY', symbol: 'USDTRYZ2026', direction: 'above', threshold: 35.5 })[0]?.state, null);
  assert.equal(setContractAlert([Z26], { market: 'USDTRY', symbol: 'USDTRYZ2026', direction: 'below', threshold: 35 })[0]?.state, null);
});

test('an empty contract or a threshold that is not a number sets nothing', () => {
  assert.deepEqual(setContractAlert([Z26], { market: '', symbol: 'X', direction: 'above', threshold: 1 }), [Z26]);
  assert.deepEqual(setContractAlert([Z26], { market: 'USDTRY', symbol: '', direction: 'above', threshold: 1 }), [Z26]);
  assert.deepEqual(setContractAlert([], { market: 'USDTRY', symbol: 'X', direction: 'above', threshold: Number.NaN }), []);
});

test('removing an alert drops only that contract\'s', () => {
  assert.deepEqual(removeContractAlert([Z26, EUR], 'USDTRY', 'USDTRYZ2026'), [EUR]);
  assert.deepEqual(removeContractAlert([Z26, EUR], 'USDTRY', 'EURTRYZ2026'), [Z26, EUR]);
  assert.deepEqual(removeContractAlert([], 'USDTRY', 'USDTRYZ2026'), []);
});
