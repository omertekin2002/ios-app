import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  ALERTS_KEY,
  isAlertOn,
  isSpotAlertOn,
  readAlerts,
  removeContractAlert,
  removeSpotAlert,
  saveAlerts,
  setContractAlert,
  setSpotAlert,
  type AlertState,
  type ContractAlert,
  type SpotAlert,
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

// ---------------------------------------------------------------------------------------------
// Spot price alerts
// ---------------------------------------------------------------------------------------------

function spot(market: string, overrides: Partial<SpotAlert> = {}): SpotAlert {
  return { kind: 'spot-price', market, direction: 'above', threshold: 51, state: null, ...overrides };
}

const USD_SPOT = spot('USDTRY', { state: { ...STATE, lastValue: 51.2345 } });
const XAU_SPOT = spot('XAUTRY', { direction: 'below', threshold: 5800 });

test('spot alerts are saved and read back with contract alerts in one entry, in order', async () => {
  const storage = new MemoryStorage();
  assert.equal(await saveAlerts(storage, [Z26, USD_SPOT, EUR, XAU_SPOT]), true);
  assert.deepEqual(await readAlerts(storage), [Z26, USD_SPOT, EUR, XAU_SPOT]);
  assert.deepEqual(JSON.parse(storage.items.get(ALERTS_KEY) ?? 'null'), { alerts: [Z26, USD_SPOT, EUR, XAU_SPOT] });
});

test('contract alerts saved before spot alerts existed read unchanged', async () => {
  const storage = new MemoryStorage();
  storage.items.set(ALERTS_KEY, JSON.stringify({ alerts: [Z26, EUR] }));
  assert.deepEqual(await readAlerts(storage), [Z26, EUR]);
});

test('a spot alert keeps no symbol, and a repeated market spot is read once, the first kept', async () => {
  const storage = new MemoryStorage();
  storage.items.set(ALERTS_KEY, JSON.stringify({ alerts: [{ ...USD_SPOT, symbol: 'USDTRYZ2026' }] }));
  assert.deepEqual(await readAlerts(storage), [USD_SPOT]);
  await saveAlerts(storage, [USD_SPOT, spot('USDTRY', { threshold: 60 }), XAU_SPOT]);
  assert.deepEqual(await readAlerts(storage), [USD_SPOT, XAU_SPOT]);
  // A spot alert and a contract alert on the same market are different alerts.
  await saveAlerts(storage, [USD_SPOT, Z26]);
  assert.deepEqual(await readAlerts(storage), [USD_SPOT, Z26]);
});

test('a wrongly shaped spot alert makes the entry read as no alerts', async () => {
  const storage = new MemoryStorage();
  for (const bad of [
    { ...USD_SPOT, market: '' },
    { ...USD_SPOT, market: 7 },
    { ...USD_SPOT, direction: 'up' },
    { ...USD_SPOT, threshold: null },
  ]) {
    const value = JSON.stringify({ alerts: [Z26, bad] });
    storage.items.set(ALERTS_KEY, value);
    assert.deepEqual(await readAlerts(storage), [], value);
  }
});

test('setting a spot alert adds it last, or replaces the market\'s spot alert in place', () => {
  const added = setSpotAlert([Z26], { market: 'USDTRY', direction: 'above', threshold: 51 });
  assert.deepEqual(added, [Z26, spot('USDTRY')]);
  const withXau = setSpotAlert(added, { market: 'XAUTRY', direction: 'below', threshold: 5800 });
  assert.deepEqual(withXau, [Z26, spot('USDTRY'), XAU_SPOT]);
  const replaced = setSpotAlert(withXau, { market: 'USDTRY', direction: 'below', threshold: 50.5 });
  assert.deepEqual(replaced, [Z26, spot('USDTRY', { direction: 'below', threshold: 50.5 }), XAU_SPOT]);
  // Never touches the market's contract alerts.
  assert.deepEqual(replaced.filter((alert) => alert.kind === 'contract-yield'), [Z26]);
});

test('saving a spot alert\'s same direction and threshold keeps its state; a change starts it again', () => {
  assert.deepEqual(setSpotAlert([USD_SPOT], { market: 'USDTRY', direction: 'above', threshold: 51 }), [USD_SPOT]);
  assert.equal(setSpotAlert([USD_SPOT], { market: 'USDTRY', direction: 'above', threshold: 51.5 })[0]?.state, null);
  assert.equal(setSpotAlert([USD_SPOT], { market: 'USDTRY', direction: 'below', threshold: 51 })[0]?.state, null);
});

test('an empty market or a threshold that is not a number sets no spot alert', () => {
  assert.deepEqual(setSpotAlert([USD_SPOT], { market: '', direction: 'above', threshold: 1 }), [USD_SPOT]);
  assert.deepEqual(setSpotAlert([], { market: 'USDTRY', direction: 'above', threshold: Number.POSITIVE_INFINITY }), []);
});

test('removing a spot alert drops only that market\'s spot alert', () => {
  assert.deepEqual(removeSpotAlert([Z26, USD_SPOT, XAU_SPOT], 'USDTRY'), [Z26, XAU_SPOT]);
  assert.deepEqual(removeSpotAlert([Z26, XAU_SPOT], 'USDTRY'), [Z26, XAU_SPOT]);
  // Removing a contract alert leaves the market's spot alert.
  assert.deepEqual(removeContractAlert([Z26, USD_SPOT], 'USDTRY', 'USDTRYZ2026'), [USD_SPOT]);
});

test('a contract alert and a spot alert are told apart', () => {
  assert.equal(isAlertOn(Z26, 'USDTRY', 'USDTRYZ2026'), true);
  assert.equal(isAlertOn(USD_SPOT, 'USDTRY', 'USDTRYZ2026'), false);
  assert.equal(isSpotAlertOn(USD_SPOT, 'USDTRY'), true);
  assert.equal(isSpotAlertOn(USD_SPOT, 'EURTRY'), false);
  assert.equal(isSpotAlertOn(Z26, 'USDTRY'), false);
});
