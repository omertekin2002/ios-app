import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { parseMarketSnapshot, type MarketSnapshot } from '../data/market/schema.ts';
import { marketTabsOf, selectedMarketKeyOf, selectedMarketOf } from './market-select.ts';

function fixtureRaw(): any {
  return JSON.parse(readFileSync(new URL('../data/market/fixtures/market.v4.json', import.meta.url), 'utf8'));
}

function snapshot(): MarketSnapshot {
  return parseMarketSnapshot(fixtureRaw());
}

/** The fixture without one market, as if futuresyield stopped publishing it. */
function snapshotWithout(key: string): MarketSnapshot {
  const raw = fixtureRaw();
  delete raw.markets[key];
  raw.market_order = raw.market_order.filter((k: string) => k !== key);
  return parseMarketSnapshot(raw);
}

test('first launch (no preference) shows default_market', () => {
  const market = selectedMarketOf(snapshot(), null);
  assert.equal(market.key, 'USDTRY');
  assert.equal(market.pair, 'USD/TRY');
});

test('a preferred market the file has is shown, with its own price digits and contracts', () => {
  const eur = selectedMarketOf(snapshot(), 'EURTRY');
  assert.equal(eur.pair, 'EUR/TRY');
  assert.equal(eur.priceDigits, 4);
  assert.equal(eur.contracts.length, 4);

  const xau = selectedMarketOf(snapshot(), 'XAUTRY');
  assert.equal(xau.pair, 'XAU/TRY');
  assert.equal(xau.priceDigits, 2);
  assert.equal(xau.contracts.length, 3);
});

test('an unknown or unusable preference falls back to default_market', () => {
  for (const preferred of ['GBPTRY', '', 'usdtry', 'toString', '__proto__', 'constructor']) {
    assert.equal(selectedMarketKeyOf(snapshot(), preferred), 'USDTRY', `preferred ${JSON.stringify(preferred)}`);
    assert.equal(selectedMarketOf(snapshot(), preferred).key, 'USDTRY');
  }
});

test('a preferred market that a new file no longer has falls back to default_market', () => {
  const next = snapshotWithout('XAUTRY');
  assert.equal(selectedMarketOf(next, 'XAUTRY').key, 'USDTRY');
  assert.equal(selectedMarketOf(next, 'EURTRY').key, 'EURTRY');
});

test('a new snapshot keeps the preferred market', () => {
  const first = snapshot();
  const raw = fixtureRaw();
  raw.generated_at = '2026-12-02T10:00:00+03:00';
  const refreshed = parseMarketSnapshot(raw);
  assert.equal(selectedMarketOf(first, 'XAUTRY').key, 'XAUTRY');
  assert.equal(selectedMarketOf(refreshed, 'XAUTRY').key, 'XAUTRY');
});

test('tabs follow market_order, labelled by pair, with exactly the shown market selected', () => {
  assert.deepEqual(marketTabsOf(snapshot(), null), [
    { key: 'USDTRY', pair: 'USD/TRY', selected: true },
    { key: 'EURTRY', pair: 'EUR/TRY', selected: false },
    { key: 'XAUTRY', pair: 'XAU/TRY', selected: false },
  ]);
  assert.deepEqual(
    marketTabsOf(snapshot(), 'XAUTRY').map((tab) => [tab.key, tab.selected]),
    [['USDTRY', false], ['EURTRY', false], ['XAUTRY', true]],
  );
  assert.deepEqual(
    marketTabsOf(snapshot(), 'GBPTRY').map((tab) => tab.selected),
    [true, false, false],
  );
});

test('tabs use the file order, not the order of the markets object', () => {
  const raw = fixtureRaw();
  raw.market_order = ['XAUTRY', 'USDTRY', 'EURTRY'];
  const tabs = marketTabsOf(parseMarketSnapshot(raw), null);
  assert.deepEqual(tabs.map((tab) => tab.key), ['XAUTRY', 'USDTRY', 'EURTRY']);
  assert.deepEqual(tabs.map((tab) => tab.selected), [false, true, false]);
});
