import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  defaultMarketOf,
  InvalidMarketDataError,
  parseMarketSnapshot,
  UnsupportedSchemaError,
  type SpotPaceWindow,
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
      annualizedPremiumPercent: source.annualized_premium_percent,
      dailyYieldPercent: source.daily_yield_percent,
      monthlyYieldPercent: source.monthly_yield_percent,
      source: source.source,
      open: source.open,
      high: source.high,
      low: source.low,
      volume: source.volume,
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
    [(raw) => (raw.markets.USDTRY.contracts[0].daily_yield_percent = '0.08'), 'markets.USDTRY.contracts[0].daily_yield_percent'],
    [(raw) => (raw.markets.XAUTRY.contracts[1].source = 42), 'markets.XAUTRY.contracts[1].source'],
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

test('reads the detail fields of every market in the fixture as published', () => {
  const raw = loadFixture();
  const snapshot = parseMarketSnapshot(raw);
  for (const key of ['USDTRY', 'EURTRY', 'XAUTRY']) {
    snapshot.markets[key].contracts.forEach((contract, index) => {
      const source = raw.markets[key].contracts[index];
      assert.equal(contract.annualizedPremiumPercent, source.annualized_premium_percent);
      assert.equal(contract.dailyYieldPercent, source.daily_yield_percent);
      assert.equal(contract.monthlyYieldPercent, source.monthly_yield_percent);
      assert.equal(contract.source, source.source);
    });
  }
  assert.equal(snapshot.markets.USDTRY.contracts[0].source, 'TradingView via borsapy');
});

test('accepts a contract missing the optional detail fields and reads them as null', () => {
  const raw = loadFixture();
  const source = raw.markets.EURTRY.contracts[0];
  delete source.annualized_premium_percent;
  delete source.daily_yield_percent;
  delete source.monthly_yield_percent;
  delete source.source;

  const contract = parseMarketSnapshot(raw).markets.EURTRY.contracts[0];
  assert.equal(contract.annualizedPremiumPercent, null);
  assert.equal(contract.dailyYieldPercent, null);
  assert.equal(contract.monthlyYieldPercent, null);
  assert.equal(contract.source, null);
  assert.equal(contract.last, source.last);
});

test('keeps published null detail fields as null, never 0', () => {
  const raw = loadFixture();
  const source = raw.markets.USDTRY.contracts[2];
  source.annualized_premium_percent = null;
  source.daily_yield_percent = null;
  source.monthly_yield_percent = null;
  source.source = null;

  const contract = parseMarketSnapshot(raw).markets.USDTRY.contracts[2];
  assert.equal(contract.annualizedPremiumPercent, null);
  assert.equal(contract.dailyYieldPercent, null);
  assert.equal(contract.monthlyYieldPercent, null);
  assert.equal(contract.source, null);
});

test('reads every contract\'s published session values unchanged, a volume of 0 as 0', () => {
  const raw = loadFixture();
  const snapshot = parseMarketSnapshot(raw);
  let zeroVolumes = 0;
  let nullVolumes = 0;
  for (const key of ['USDTRY', 'EURTRY', 'XAUTRY']) {
    snapshot.markets[key].contracts.forEach((contract, index) => {
      const source = raw.markets[key].contracts[index];
      assert.equal(contract.open, source.open ?? null);
      assert.equal(contract.high, source.high ?? null);
      assert.equal(contract.low, source.low ?? null);
      assert.equal(contract.volume, source.volume ?? null);
      if (source.volume === 0) zeroVolumes += 1;
      if (source.volume === null) nullVolumes += 1;
    });
  }
  const first = snapshot.markets.USDTRY.contracts[0];
  assert.deepEqual([first.open, first.high, first.low, first.volume], [52.15, 52.15, 52.093, 313576]);
  // The fixture publishes a volume of 0.0 (kept as 0, not read as missing) and null volumes.
  assert.ok(zeroVolumes > 0 && nullVolumes > 0, 'the fixture has a 0 and a null volume');
});

test('reads missing, null or malformed session values as null and still reads the file', () => {
  const raw = loadFixture();
  const contracts = raw.markets.USDTRY.contracts;
  for (const field of ['open', 'high', 'low', 'volume']) delete contracts[0][field];
  Object.assign(contracts[1], { open: null, high: null, low: null, volume: null });
  Object.assign(contracts[2], { open: '52.15', high: true, low: [52], volume: { value: 4 } });
  Object.assign(contracts[3], { open: Number.POSITIVE_INFINITY, high: Number.NaN, low: Number.NEGATIVE_INFINITY, volume: Number.NaN });

  const usd = parseMarketSnapshot(raw).markets.USDTRY;
  for (const index of [0, 1, 2, 3]) {
    const contract = usd.contracts[index];
    assert.deepEqual([contract.open, contract.high, contract.low, contract.volume], [null, null, null, null], `contract ${index}`);
    assert.equal(contract.last, contracts[index].last, `contract ${index} keeps its other values`);
  }
  // A malformed session value never rejects the file, even when it comes from a non-finite literal.
  const text = JSON.stringify(loadFixture()).replace('"volume":313576', '"volume":1e400');
  assert.equal(parseMarketSnapshot(JSON.parse(text)).markets.USDTRY.contracts[0].volume, null);
});

/** A published spot pace window as the reader returns it. */
function windowOf(source: any) {
  return {
    lookbackDays: source.lookback_days,
    startDate: source.start_date,
    startSpot: source.start_spot,
    endDate: source.end_date,
    endSpot: source.end_spot,
    annualizedPercent: source.annualized_percent,
  };
}

/** The snapshot with every market's `spotTrend` left out, to compare the rest of two readings. */
function withoutTrends(snapshot: ReturnType<typeof parseMarketSnapshot>) {
  return {
    ...snapshot,
    markets: Object.fromEntries(
      Object.entries(snapshot.markets).map(([key, { spotTrend: _trend, ...market }]) => [key, market]),
    ),
  };
}

test("reads USD/TRY's spot pace with its headline and three windows as published, and null for the others", () => {
  const raw = loadFixture();
  const snapshot = parseMarketSnapshot(raw);
  const source = raw.markets.USDTRY.spot_trend;

  assert.deepEqual(snapshot.markets.USDTRY.spotTrend, {
    ...windowOf(source),
    selection: 'highest_daily_factor',
    source: 'Daily close via borsapy FX history vs. current spot',
    windows: source.windows.map(windowOf),
  });
  assert.deepEqual(
    snapshot.markets.USDTRY.spotTrend?.windows.map((window: SpotPaceWindow) => window.lookbackDays),
    [365, 180, 30],
  );
  assert.equal(snapshot.markets.USDTRY.spotTrend?.annualizedPercent, 22.17994923529769);
  assert.equal(snapshot.markets.EURTRY.spotTrend, null);
  assert.equal(snapshot.markets.XAUTRY.spotTrend, null);
});

test('reads an older spot pace without windows or selection, with no windows and no selection', () => {
  const raw = loadFixture();
  delete raw.markets.USDTRY.spot_trend.windows;
  delete raw.markets.USDTRY.spot_trend.selection;
  const trend = parseMarketSnapshot(raw).markets.USDTRY.spotTrend;
  assert.equal(trend?.lookbackDays, 180);
  assert.equal(trend?.selection, null);
  assert.deepEqual(trend?.windows, []);

  raw.markets.USDTRY.spot_trend.windows = null;
  raw.markets.USDTRY.spot_trend.selection = null;
  raw.markets.USDTRY.spot_trend.source = null;
  const nulls = parseMarketSnapshot(raw).markets.USDTRY.spotTrend;
  assert.deepEqual([nulls?.windows, nulls?.selection, nulls?.source], [[], null, null]);
});

test('skips a malformed spot pace window and keeps the others in published order', () => {
  const raw = loadFixture();
  const windows = raw.markets.USDTRY.spot_trend.windows;
  windows[1].start_spot = '46.0546';
  windows.push(null, 3, [], { ...windows[0], lookback_days: 0 }, { ...windows[0], end_date: '' });
  windows.push({ ...windows[2], annualized_percent: 1e400 }, { ...windows[2], lookback_days: 7.5 });
  // futuresyield's placeholder for a window it couldn't measure.
  windows.push({ lookback_days: 90, daily_factor: null });
  // Dates that aren't YYYY-MM-DD dates that exist.
  for (const date of ['2026-02-30', '2025-02-29', '2026-13-01', '2026-00-10', '2026-12-1', '2026-12-01T00:00:00Z', '1 Dec 2026']) {
    windows.push({ ...windows[0], start_date: date }, { ...windows[2], end_date: date });
  }
  // 29 February in a leap year exists.
  windows.push({ ...windows[2], start_date: '2024-02-29' });
  const trend = parseMarketSnapshot(raw).markets.USDTRY.spotTrend;
  assert.deepEqual(
    trend?.windows.map((window) => window.lookbackDays),
    [365, 30, 30],
  );
});

test('a missing, null or malformed spot_trend reads as null and leaves the rest of the snapshot as it was', () => {
  const baseline = loadFixture();
  delete baseline.markets.USDTRY.spot_trend;
  const expected = parseMarketSnapshot(baseline);
  assert.equal(expected.markets.USDTRY.spotTrend, null);

  const broken: Array<[string, (trend: any) => unknown]> = [
    ['null', () => null],
    ['a string', () => 'fast'],
    ['a list', (trend) => [trend]],
    ['a missing lookback', (trend) => ({ ...trend, lookback_days: undefined })],
    ['a negative lookback', (trend) => ({ ...trend, lookback_days: -30 })],
    ['a fractional lookback', (trend) => ({ ...trend, lookback_days: 30.5 })],
    ['a numeric start date', (trend) => ({ ...trend, start_date: 20260604 })],
    ['an empty end date', (trend) => ({ ...trend, end_date: '' })],
    ['an impossible start date', (trend) => ({ ...trend, start_date: '2026-06-31' })],
    ['a string spot', (trend) => ({ ...trend, end_spot: '50.83667' })],
    ['a null pace', (trend) => ({ ...trend, annualized_percent: null })],
    ['a numeric selection', (trend) => ({ ...trend, selection: 1 })],
    ['an empty source', (trend) => ({ ...trend, source: '' })],
    ['windows as an object', (trend) => ({ ...trend, windows: { 0: trend.windows[0] } })],
  ];
  for (const [name, make] of broken) {
    const raw = loadFixture();
    const value = make(raw.markets.USDTRY.spot_trend);
    if (value === undefined) delete raw.markets.USDTRY.spot_trend;
    else raw.markets.USDTRY.spot_trend = JSON.parse(JSON.stringify(value));
    const snapshot = parseMarketSnapshot(raw);
    assert.equal(snapshot.markets.USDTRY.spotTrend, null, name);
    assert.deepEqual(snapshot, expected, name);
  }

  // A broken trend never changes the other markets either.
  const raw = loadFixture();
  raw.markets.USDTRY.spot_trend = { lookback_days: 'thirty' };
  assert.deepEqual(withoutTrends(parseMarketSnapshot(raw)), withoutTrends(parseMarketSnapshot(loadFixture())));
});
