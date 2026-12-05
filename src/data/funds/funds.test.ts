/**
 * The funds data layer: reader, fetch, cache and one refresh.
 *
 * `fixtures/funds.trimmed.json` is a trimmed real copy of
 * https://omertekin2002.github.io/fund-returns/data/funds.json as fetched on 2026-12-04
 * (`fetchedAt` 2026-12-03T07:15:32Z). The top-level fields are unchanged (so `fundCount` still says
 * 1078); `funds` keeps 12 of the 1,078 entries unchanged except that `prices`, like `priceDates`,
 * keeps only its last 5 values. The 12 cover all 9 umbrellas, the top 1-year returns, a 0 and a
 * negative 1-year return, two `null` risks and two `null` 1-year returns.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { HttpStatusError, NetworkError, TimeoutError, type FetchLike } from '../http.ts';
import type { KeyValueStorage } from '../market/cache.ts';
import { FUNDS_CACHE_KEY, readCachedFunds, saveFundsIfNotOlder } from './cache.ts';
import { fetchFunds, FUNDS_URL } from './fetch.ts';
import { loadCachedFunds, refreshFunds } from './load.ts';
import { InvalidFundsDataError, latestPriceOf, parseFundsSnapshot, priceHistoryOf } from './schema.ts';

function fundsFixture(fetchedAt?: string): any {
  const raw = JSON.parse(readFileSync(new URL('./fixtures/funds.trimmed.json', import.meta.url), 'utf8'));
  if (fetchedAt !== undefined) raw.fetchedAt = fetchedAt;
  return raw;
}

const OLDER = '2026-12-02T07:15:00Z';
const NEWER = '2026-12-03T07:15:32Z';

class MemoryStorage implements KeyValueStorage {
  readonly items = new Map<string, string>();
  async getItem(key: string): Promise<string | null> {
    return this.items.get(key) ?? null;
  }
  async setItem(key: string, value: string): Promise<void> {
    this.items.set(key, value);
  }
}

function storageWith(raw: unknown): MemoryStorage {
  const storage = new MemoryStorage();
  storage.items.set(FUNDS_CACHE_KEY, JSON.stringify({ savedAt: '2026-12-02T08:00:00.000Z', raw }));
  return storage;
}

function fakeFetch(body: unknown, status = 200): FetchLike & { urls: string[] } {
  const urls: string[] = [];
  const fn: FetchLike = async (url) => {
    urls.push(url);
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
    };
  };
  return Object.assign(fn, { urls });
}

// schema.ts

test('reads every fixture fund with values as published', () => {
  const snapshot = parseFundsSnapshot(fundsFixture());
  assert.equal(snapshot.fetchedAt, '2026-12-03T07:15:32Z');
  assert.equal(snapshot.funds.length, 12);
  assert.equal(snapshot.skipped, 0);
  assert.deepEqual(snapshot.funds[0], {
    code: 'AAL',
    name: 'ATA PORTFÖY PARA PİYASASI (TL) FONU',
    umbrella: 'Para Piyasası Şemsiye Fonu',
    risk: 1,
    returns: { '1m': 1.362, '3m': 7.5959, '6m': 15.3091, '1y': 39.1071, ytd: 34.789, '3y': 242.1994, '5y': 414.9598 },
    size: 1097694261.28,
    latestPrice: { price: 3.803447, date: '2026-12-03' },
    priceHistory: [
      { date: '2026-11-27', price: 3.784365 },
      { date: '2026-11-30', price: 3.792112 },
      { date: '2026-12-01', price: 3.795529 },
      { date: '2026-12-02', price: 3.799542 },
      { date: '2026-12-03', price: 3.803447 },
    ],
  });
  assert.equal(new Set(snapshot.funds.map((fund) => fund.umbrella)).size, 9);
});

test('keeps null risk and null returns as missing, never 0', () => {
  const { funds } = parseFundsSnapshot(fundsFixture());
  const byCode = new Map(funds.map((fund) => [fund.code, fund]));
  assert.equal(byCode.get('AJK')?.risk, null);
  assert.equal(byCode.get('BAG')?.returns['1y'], null);
  assert.equal(byCode.get('AES')?.returns['1y'], 0);
});

test('skips a malformed fund entry and keeps the rest', () => {
  const raw = fundsFixture();
  raw.funds.push(null, 'AAA', { name: 'NO CODE' }, { code: 'NONAME' }, { code: 7, name: 'NUMERIC CODE' });
  raw.funds.push({ code: 'ZZZ', name: 'ONLY THE REQUIRED FIELDS' });
  const snapshot = parseFundsSnapshot(raw);
  assert.equal(snapshot.funds.length, 13);
  assert.equal(snapshot.skipped, 5);
  assert.deepEqual(snapshot.funds.at(-1), {
    code: 'ZZZ',
    name: 'ONLY THE REQUIRED FIELDS',
    umbrella: null,
    risk: null,
    returns: { '1m': null, '3m': null, '6m': null, '1y': null, ytd: null, '3y': null, '5y': null },
    size: null,
    latestPrice: null,
    priceHistory: [],
  });
});

test('ignores unknown fields', () => {
  const raw = fundsFixture();
  raw.schema = 'later';
  for (const fund of raw.funds) fund.sharpe = 1.2;
  assert.equal(parseFundsSnapshot(raw).funds.length, 12);
});

test('keeps each fund\'s latest price with the date at the same index of priceDates', () => {
  const { funds } = parseFundsSnapshot(fundsFixture());
  const byCode = new Map(funds.map((fund) => [fund.code, fund]));
  assert.deepEqual(byCode.get('AFO')?.latestPrice, { price: 1.1821, date: '2026-12-03' });
  assert.deepEqual(byCode.get('AJK')?.latestPrice, { price: 68.930367, date: '2026-12-03' });
  // AES's last published price is null in the file.
  assert.equal(byCode.get('AES')?.latestPrice, null);
  // The full lists are not kept.
  assert.equal('prices' in (byCode.get('AAL') ?? {}), false);
});

test('a missing or malformed priceDates or prices reads as no latest price, never an error', () => {
  for (const priceDates of [undefined, null, 'x', {}, []]) {
    const raw = fundsFixture();
    raw.priceDates = priceDates;
    const snapshot = parseFundsSnapshot(raw);
    assert.equal(snapshot.funds.length, 12, String(priceDates));
    assert.ok(snapshot.funds.every((fund) => fund.latestPrice === null), String(priceDates));
  }
  for (const prices of [undefined, null, 'x', {}, []]) {
    const raw = fundsFixture();
    for (const fund of raw.funds) fund.prices = prices;
    const snapshot = parseFundsSnapshot(raw);
    assert.equal(snapshot.funds.length, 12, String(prices));
    assert.ok(snapshot.funds.every((fund) => fund.latestPrice === null), String(prices));
  }
});

test('keeps each fund\'s price series dated by priceDates, with a missing price as null, never 0', () => {
  const { funds } = parseFundsSnapshot(fundsFixture());
  for (const fund of funds) assert.equal(fund.priceHistory.length, 5, fund.code);
  const byCode = new Map(funds.map((fund) => [fund.code, fund]));
  // AES's last published price is null in the file: it stays in the series as a gap.
  assert.deepEqual(byCode.get('AES')?.priceHistory, [
    { date: '2026-11-27', price: 0.200535 },
    { date: '2026-11-30', price: 0.204578 },
    { date: '2026-12-01', price: 0.205584 },
    { date: '2026-12-02', price: 0.205111 },
    { date: '2026-12-03', price: null },
  ]);
});

test('a missing or malformed priceDates or prices reads as no price history, never an error', () => {
  for (const priceDates of [undefined, null, 'x', {}, [], ['2026-12-03']]) {
    const raw = fundsFixture();
    raw.priceDates = priceDates;
    const snapshot = parseFundsSnapshot(raw);
    assert.equal(snapshot.funds.length, 12, String(priceDates));
    assert.ok(snapshot.funds.every((fund) => fund.priceHistory.length === 0), String(priceDates));
  }
  const raw = fundsFixture();
  raw.funds[0].prices = raw.funds[0].prices.slice(1);
  raw.funds[1].prices = 'x';
  const snapshot = parseFundsSnapshot(raw);
  assert.equal(snapshot.funds.length, 12);
  assert.deepEqual(snapshot.funds[0]?.priceHistory, []);
  assert.deepEqual(snapshot.funds[1]?.priceHistory, []);
  assert.equal(snapshot.funds[2]?.priceHistory.length, 5);
});

test('priceHistoryOf keeps every entry, reading non-numbers as null', () => {
  const dates = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'];
  assert.deepEqual(priceHistoryOf([1.5, null, 'x', 0], dates), [
    { date: '2026-12-01', price: 1.5 },
    { date: '2026-12-02', price: null },
    { date: '2026-12-03', price: null },
    { date: '2026-12-04', price: 0 },
  ]);
  assert.deepEqual(priceHistoryOf([Number.NaN, Infinity, 2, 3], dates).map((p) => p.price), [null, null, 2, 3]);
  assert.deepEqual(priceHistoryOf([], []), []);
});

test('priceHistoryOf is empty for missing or mismatched lists, or a malformed date', () => {
  const dates = ['2026-12-01', '2026-12-02', '2026-12-03'];
  for (const prices of [undefined, null, 'x', 3, {}]) assert.deepEqual(priceHistoryOf(prices, dates), []);
  assert.deepEqual(priceHistoryOf([1, 2], dates), []);
  assert.deepEqual(priceHistoryOf([1, 2, 3, 4], dates), []);
  assert.deepEqual(priceHistoryOf([1, 2, 3], null), []);
  assert.deepEqual(priceHistoryOf([1, 2, 3], ['2026-12-01', '', '2026-12-03']), []);
  assert.deepEqual(priceHistoryOf([1, 2, 3], ['2026-12-01', 20261202, '2026-12-03']), []);
});

test('latestPriceOf takes the last price and the date at its index', () => {
  const dates = ['2026-12-01', '2026-12-02', '2026-12-03'];
  assert.deepEqual(latestPriceOf([1, 2, 3.807574], dates), { price: 3.807574, date: '2026-12-03' });
  assert.deepEqual(latestPriceOf([0], ['2026-12-03']), { price: 0, date: '2026-12-03' });
  // Only the last value counts: a gap earlier is fine.
  assert.deepEqual(latestPriceOf([null, 'x', 5], dates), { price: 5, date: '2026-12-03' });
});

test('latestPriceOf is null for a missing, empty, non-numeric-at-the-end or mismatched prices', () => {
  const dates = ['2026-12-01', '2026-12-02', '2026-12-03'];
  for (const prices of [undefined, null, 'x', 3, {}, []]) assert.equal(latestPriceOf(prices, dates), null);
  for (const last of [null, '3.8', Number.NaN, Number.POSITIVE_INFINITY, undefined, {}]) {
    assert.equal(latestPriceOf([1, 2, last], dates), null, String(last));
  }
  assert.equal(latestPriceOf([1, 2], dates), null);
  assert.equal(latestPriceOf([1, 2, 3, 4], dates), null);
  assert.equal(latestPriceOf([1, 2, 3], null), null);
  assert.equal(latestPriceOf([1, 2, 3], ['2026-12-01', '2026-12-02', '']), null);
  assert.equal(latestPriceOf([1, 2, 3], ['2026-12-01', '2026-12-02', 20261203]), null);
});

test('a malformed top level is an InvalidFundsDataError naming the field', () => {
  const cases: [unknown, string][] = [
    [null, '$'],
    [[], '$'],
    [{ ...fundsFixture(), funds: {} }, 'funds'],
    [{ ...fundsFixture(), funds: undefined }, 'funds'],
    [{ ...fundsFixture(), fetchedAt: 'yesterday' }, 'fetchedAt'],
    [{ ...fundsFixture(), fetchedAt: 1733210132 }, 'fetchedAt'],
  ];
  for (const [raw, path] of cases) {
    assert.throws(
      () => parseFundsSnapshot(raw),
      (error: unknown) => error instanceof InvalidFundsDataError && error.path === path,
      path,
    );
  }
});

// fetch.ts

test('fetches the public funds URL and reads it', async () => {
  const fetch = fakeFetch(fundsFixture());
  const result = await fetchFunds({ fetch });
  assert.deepEqual(fetch.urls, ['https://omertekin2002.github.io/fund-returns/data/funds.json']);
  assert.equal(FUNDS_URL, fetch.urls[0]);
  assert.equal(result.snapshot.funds.length, 12);
  assert.equal((result.raw as any).fundCount, 1078);
});

test('fetch failures are the shared typed errors, worded for the fund data', async () => {
  await assert.rejects(fetchFunds({ fetch: fakeFetch('Not Found', 404) }), (error: unknown) => {
    assert.ok(error instanceof HttpStatusError);
    assert.equal(error.status, 404);
    assert.match(error.message, /^The fund data server answered HTTP 404$/);
    return true;
  });
  const offline: FetchLike = async () => {
    throw new TypeError('Network request failed');
  };
  await assert.rejects(fetchFunds({ fetch: offline }), /^NetworkError: Could not reach the fund data/);
  const hanging: FetchLike = () => new Promise(() => {});
  await assert.rejects(fetchFunds({ fetch: hanging, timeoutMs: 20 }), TimeoutError);
  await assert.rejects(fetchFunds({ fetch: fakeFetch('<html>') }), InvalidFundsDataError);
});

// cache.ts

test('a saved copy reads back; a corrupt or rejected entry reads as no cache', async () => {
  const storage = new MemoryStorage();
  const raw = fundsFixture();
  assert.equal(await readCachedFunds(storage), null);
  assert.equal(await saveFundsIfNotOlder(storage, { raw, snapshot: parseFundsSnapshot(raw) }, new Date('2026-12-04T00:00:00Z')), true);
  const cached = await readCachedFunds(storage);
  assert.equal(cached?.savedAt, '2026-12-04T00:00:00.000Z');
  assert.equal(cached?.snapshot.funds.length, 12);

  for (const text of ['{not json', 'null', JSON.stringify({ raw }), JSON.stringify({ savedAt: 'x', raw: { funds: 'no' } })]) {
    const bad = new MemoryStorage();
    bad.items.set(FUNDS_CACHE_KEY, text);
    assert.equal(await readCachedFunds(bad), null, text);
  }
});

test('a failed cache write is reported as false, not thrown', async () => {
  const full: KeyValueStorage = {
    getItem: async () => null,
    setItem: async () => {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    },
  };
  const raw = fundsFixture();
  assert.equal(await saveFundsIfNotOlder(full, { raw, snapshot: parseFundsSnapshot(raw) }), false);
  const outcome = await refreshFunds({ fetch: fakeFetch(raw), storage: full });
  assert.ok(outcome.ok);
  assert.equal(outcome.saved, false);
  assert.equal(outcome.snapshot.funds.length, 12);
});

// load.ts

test('cache first, then a newer fetch replaces it', async () => {
  const storage = storageWith(fundsFixture(OLDER));
  assert.equal((await loadCachedFunds({ storage }))?.snapshot.fetchedAt, OLDER);
  const outcome = await refreshFunds({ fetch: fakeFetch(fundsFixture(NEWER)), storage });
  assert.ok(outcome.ok && outcome.saved);
  assert.equal((await readCachedFunds(storage))?.snapshot.fetchedAt, NEWER);
});

test('an older fetch does not replace the cache', async () => {
  const storage = storageWith(fundsFixture(NEWER));
  const before = storage.items.get(FUNDS_CACHE_KEY);
  const outcome = await refreshFunds({ fetch: fakeFetch(fundsFixture(OLDER)), storage });
  assert.ok(outcome.ok);
  assert.equal(outcome.saved, false);
  assert.equal(storage.items.get(FUNDS_CACHE_KEY), before);
});

test('a failed refresh keeps the cache and reports a typed error', async () => {
  const storage = storageWith(fundsFixture(OLDER));
  const before = storage.items.get(FUNDS_CACHE_KEY);
  const invalid = await refreshFunds({ fetch: fakeFetch({ fetchedAt: NEWER }), storage });
  assert.ok(!invalid.ok && invalid.error instanceof InvalidFundsDataError);
  const thrown = await refreshFunds({
    fetch: () => {
      throw new Error('synchronous failure');
    },
    storage,
  });
  assert.ok(!thrown.ok && thrown.error instanceof NetworkError);
  assert.equal(storage.items.get(FUNDS_CACHE_KEY), before);
});
