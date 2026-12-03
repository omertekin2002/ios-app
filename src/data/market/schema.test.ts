import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  defaultMarketOf,
  InvalidMarketDataError,
  parseMarketSnapshot,
  UnsupportedSchemaError,
} from './schema.ts';

function loadFixture(): any {
  return JSON.parse(readFileSync(new URL('./fixtures/market.v4.json', import.meta.url), 'utf8'));
}

function assertInvalidAt(json: unknown, path: string): void {
  assert.throws(
    () => parseMarketSnapshot(json),
    (error: unknown) => {
      assert.ok(error instanceof InvalidMarketDataError, `expected InvalidMarketDataError, got ${error}`);
      assert.equal(error.path, path);
      assert.match(error.message, new RegExp(path.replace(/[[\].]/g, '\\$&')));
      return true;
    },
  );
}

test('parses the bundled fixture', () => {
  const raw = loadFixture();
  const snapshot = parseMarketSnapshot(raw);

  assert.equal(snapshot.schemaVersion, 4);
  assert.equal(snapshot.generatedAt, raw.generated_at);
  assert.equal(snapshot.marketDate, raw.market_date);
  assert.equal(snapshot.timezone, 'Europe/Istanbul');
  assert.equal(snapshot.refreshIntervalMinutes, 60);
  assert.equal(snapshot.defaultMarket, 'USDTRY');
  assert.deepEqual(snapshot.marketOrder, ['USDTRY', 'EURTRY', 'XAUTRY']);
  assert.deepEqual(Object.keys(snapshot.markets).sort(), ['EURTRY', 'USDTRY', 'XAUTRY']);

  const usd = defaultMarketOf(snapshot);
  assert.equal(usd.key, 'USDTRY');
  assert.equal(usd.pair, 'USD/TRY');
  assert.equal(usd.priceDigits, 4);
  assert.equal(usd.spot.last, raw.markets.USDTRY.spot.last);
  assert.equal(usd.spot.changePercent, raw.markets.USDTRY.spot.change_percent);
  assert.equal(usd.spot.updatedAt, raw.markets.USDTRY.spot.updated_at);
  assert.equal(snapshot.markets.XAUTRY.priceDigits, 2);
});

test('keeps every contract in published order with its values unchanged', () => {
  const raw = loadFixture();
  const usd = parseMarketSnapshot(raw).markets.USDTRY;
  const published = raw.markets.USDTRY.contracts;

  assert.equal(usd.contracts.length, published.length);
  usd.contracts.forEach((contract, index) => {
    const source = published[index];
    assert.deepEqual(contract, {
      symbol: source.symbol,
      label: source.label,
      maturityDate: source.maturity_date,
      daysToMaturity: source.days_to_maturity,
      last: source.last,
      bid: source.bid,
      ask: source.ask,
      changePercent: source.change_percent,
      premiumPercent: source.premium_percent,
      annualizedYieldPercent: source.annualized_yield_percent,
      updatedAt: source.updated_at,
      status: source.status,
    });
  });
});

test('throws UnsupportedSchemaError for schema version 5', () => {
  const raw = loadFixture();
  raw.schema_version = 5;
  assert.throws(
    () => parseMarketSnapshot(raw),
    (error: unknown) => {
      assert.ok(error instanceof UnsupportedSchemaError);
      assert.equal(error.version, 5);
      assert.equal(error.name, 'UnsupportedSchemaError');
      return true;
    },
  );
});

test('throws UnsupportedSchemaError when schema_version is missing or not a number', () => {
  for (const version of [undefined, '4', null]) {
    const raw = loadFixture();
    raw.schema_version = version;
    assert.throws(() => parseMarketSnapshot(raw), UnsupportedSchemaError);
  }
});

test('throws InvalidMarketDataError with the path of a contract missing symbol', () => {
  const raw = loadFixture();
  delete raw.markets.USDTRY.contracts[3].symbol;
  assertInvalidAt(raw, 'markets.USDTRY.contracts[3].symbol');
});

test('reports the path of other malformed fields', () => {
  const cases: Array<[(raw: any) => void, string]> = [
    [(raw) => (raw.markets.EURTRY.contracts[0].last = '52.1'), 'markets.EURTRY.contracts[0].last'],
    [(raw) => delete raw.markets.USDTRY.contracts[0].bid, 'markets.USDTRY.contracts[0].bid'],
    [(raw) => (raw.markets.USDTRY.contracts[1].days_to_maturity = -1), 'markets.USDTRY.contracts[1].days_to_maturity'],
    [(raw) => (raw.markets.USDTRY.contracts = []), 'markets.USDTRY.contracts'],
    [(raw) => (raw.markets.USDTRY.contracts[2] = null), 'markets.USDTRY.contracts[2]'],
    [(raw) => (raw.markets.USDTRY.price_digits = 2.5), 'markets.USDTRY.price_digits'],
    [(raw) => (raw.markets.USDTRY.spot = null), 'markets.USDTRY.spot'],
    [(raw) => (raw.markets.USDTRY.spot.last = null), 'markets.USDTRY.spot.last'],
    [(raw) => (raw.markets.USDTRY.key = 'EURTRY'), 'markets.USDTRY.key'],
    [(raw) => (raw.market_order = ['USDTRY', 'GBPTRY']), 'market_order[1]'],
    [(raw) => (raw.default_market = 'GBPTRY'), 'default_market'],
    [(raw) => delete raw.generated_at, 'generated_at'],
    [(raw) => (raw.generated_at = 'yesterday'), 'generated_at'],
    [(raw) => (raw.refresh_interval_minutes = 0), 'refresh_interval_minutes'],
    [(raw) => (raw.refresh_interval_minutes = '60'), 'refresh_interval_minutes'],
    [(raw) => (raw.markets = []), 'markets'],
  ];
  for (const [mutate, path] of cases) {
    const raw = loadFixture();
    mutate(raw);
    assertInvalidAt(raw, path);
  }
});

test('reads a missing refresh_interval_minutes as null', () => {
  const raw = loadFixture();
  delete raw.refresh_interval_minutes;
  assert.equal(parseMarketSnapshot(raw).refreshIntervalMinutes, null);
});

test('rejects a root that is not an object', () => {
  for (const value of [null, [], 'market', 4]) {
    assertInvalidAt(value, '$');
  }
});

test('keeps null bid, ask and last as null, never 0', () => {
  const raw = loadFixture();
  const source = raw.markets.USDTRY.contracts[0];
  source.bid = null;
  source.ask = null;
  source.last = null;
  source.annualized_yield_percent = null;
  source.status = 'unavailable';

  const contract = parseMarketSnapshot(raw).markets.USDTRY.contracts[0];
  assert.equal(contract.bid, null);
  assert.equal(contract.ask, null);
  assert.equal(contract.last, null);
  assert.equal(contract.annualizedYieldPercent, null);
  assert.equal(contract.status, 'unavailable');
});

test('the fixture itself already has published null bids and asks', () => {
  const usd = parseMarketSnapshot(loadFixture()).markets.USDTRY;
  const quoteless = usd.contracts.filter((contract) => contract.bid === null && contract.ask === null);
  assert.ok(quoteless.length > 0);
});
