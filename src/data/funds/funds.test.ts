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

import { HttpStatusError, NetworkError, TimeoutError, type FetchLike, type FetchResponseLike } from '../http.ts';
import type { KeyValueStorage } from '../market/cache.ts';
import { FUNDS_CACHE_KEY, parseCachedFundsEntry, readCachedFunds, saveFundsIfNotOlder } from './cache.ts';
import { fetchFunds, fetchFundsConditional, FUNDS_URL } from './fetch.ts';
import { loadCachedFunds, refreshFunds, refreshFundsWithEtag } from './load.ts';
import {
  InvalidFundsDataError,
  latestPriceOf,
  parseFundsIndexSnapshot,
  parseFundsSnapshot,
  priceHistoryOf,
  type Fund,
  type FundsSnapshot,
} from './schema.ts';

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

// schema.ts: the price series is built lazily

test('a fund\'s price history is built on first read, then kept as a plain property', () => {
  const snapshot = parseFundsSnapshot(fundsFixture());
  const aal = snapshot.funds[0] as Fund;
  const before = Object.getOwnPropertyDescriptor(aal, 'priceHistory');
  assert.equal(typeof before?.get, 'function');
  assert.equal(before?.enumerable, true);
  assert.deepEqual(Object.keys(aal), ['code', 'name', 'umbrella', 'risk', 'returns', 'size', 'latestPrice', 'priceHistory']);

  const history = aal.priceHistory;
  assert.equal(history.length, 5);
  assert.strictEqual(aal.priceHistory, history);
  const after = Object.getOwnPropertyDescriptor(aal, 'priceHistory');
  assert.equal(after?.get, undefined);
  assert.strictEqual(after?.value, history);
  assert.equal(after?.enumerable, true);
  assert.equal(after?.writable, true);
  assert.deepEqual(Object.keys(aal), ['code', 'name', 'umbrella', 'risk', 'returns', 'size', 'latestPrice', 'priceHistory']);

  // Unread funds still answer every way a plain object does.
  const afo = snapshot.funds.find((fund) => fund.code === 'AFO') as Fund;
  const copy = { ...afo };
  assert.equal(Object.getOwnPropertyDescriptor(copy, 'priceHistory')?.get, undefined);
  assert.equal(copy.priceHistory.length, 5);
  assert.strictEqual(copy.priceHistory, afo.priceHistory);
  assert.equal(copy.priceHistory.at(-1)?.price, 1.1821);
  const ahu = snapshot.funds.find((fund) => fund.code === 'AHU') as Fund;
  assert.equal(JSON.parse(JSON.stringify(ahu)).priceHistory.length, 5);
  const ajk = snapshot.funds.find((fund) => fund.code === 'AJK') as Fund;
  const replaced = [{ date: '2026-12-03', price: 1 }];
  ajk.priceHistory = replaced;
  assert.strictEqual(ajk.priceHistory, replaced);
});

test('the lazy series is exactly the eager one, for every fixture fund and any price', () => {
  const raw = fundsFixture();
  const snapshot = parseFundsSnapshot(raw);
  const rawByCode = new Map<string, any>(raw.funds.map((fund: any) => [fund.code, fund]));
  for (const fund of snapshot.funds) {
    assert.deepEqual(fund.priceHistory, priceHistoryOf(rawByCode.get(fund.code).prices, raw.priceDates), fund.code);
  }

  const dates = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09'];
  const prices = [0.1 + 0.2, -0, 1e-300, 1.7976931348623157e308, 5e-324, null, 'x', 3.803447, 123456789.123456789];
  const odd = { fetchedAt: NEWER, priceDates: dates, funds: [{ code: 'ODD', name: 'ODD', prices }] };
  const [fund] = parseFundsSnapshot(odd).funds;
  const eager = priceHistoryOf(prices, dates);
  assert.deepEqual(fund?.priceHistory, eager);
  // -0 stays -0, and every double comes back bit for bit.
  fund?.priceHistory.forEach((point, i) => assert.ok(Object.is(point.price, eager[i]?.price), String(i)));
});

test('the series is read when parsed: changing the parsed JSON afterwards changes nothing', () => {
  const raw = fundsFixture();
  const snapshot = parseFundsSnapshot(raw);
  const expected = priceHistoryOf(raw.funds[0].prices, raw.priceDates);
  raw.funds[0].prices[4] = 999;
  raw.priceDates[0] = 'changed';
  assert.deepEqual(snapshot.funds[0]?.priceHistory, expected);
});

/** The fixture as the native splitter's compact index: no `prices`, each fund's latest price on its own. */
function indexOf(raw: any): { index: any; prices: Map<string, unknown[]> } {
  const prices = new Map<string, unknown[]>();
  const funds = raw.funds.map(({ prices: series, ...fund }: any) => {
    prices.set(fund.code, series);
    return { ...fund, latestPrice: latestPriceOf(series, raw.priceDates) };
  });
  return { index: { ...raw, funds }, prices };
}

test('the compact index reads the same snapshot, loading one fund\'s prices only when read', () => {
  const raw = fundsFixture();
  const full = parseFundsSnapshot(raw);
  const { index, prices } = indexOf(raw);
  const loaded: string[] = [];
  const loader = (code: string) => {
    loaded.push(code);
    return (prices.get(code) as number[] | undefined) ?? null;
  };

  const snapshot = parseFundsIndexSnapshot(JSON.stringify(index), loader);
  assert.deepEqual(loaded, []);
  assert.equal(snapshot.fetchedAt, full.fetchedAt);
  assert.equal(snapshot.skipped, 0);
  assert.deepEqual(snapshot.funds.map((fund) => fund.latestPrice), full.funds.map((fund) => fund.latestPrice));

  const aes = snapshot.funds.find((fund) => fund.code === 'AES') as Fund;
  assert.deepEqual(aes.priceHistory, full.funds.find((fund) => fund.code === 'AES')?.priceHistory);
  assert.strictEqual(aes.priceHistory, aes.priceHistory);
  assert.deepEqual(loaded, ['AES']);

  // Whole funds compare equal to the full file's, reading the rest.
  assert.deepEqual(snapshot, full);
  assert.equal(loaded.length, 12);
  assert.equal(new Set(loaded).size, 12);
});

test('the index takes a parsed object too, and reads the full file like parseFundsSnapshot', () => {
  const raw = fundsFixture();
  const { index, prices } = indexOf(raw);
  assert.deepEqual(parseFundsIndexSnapshot(index, (code) => prices.get(code) as number[]), parseFundsSnapshot(raw));
  // Entries that still have `prices` ignore the loader.
  let calls = 0;
  const fromFull = parseFundsIndexSnapshot(fundsFixture(), () => {
    calls++;
    return null;
  });
  assert.deepEqual(fromFull, parseFundsSnapshot(fundsFixture()));
  assert.equal(calls, 0);
});

test('an index latest price may be a bare price, dated by the last priceDates entry', () => {
  const base = { fetchedAt: NEWER, priceDates: ['2026-12-02', '2026-12-03'] };
  const read = (latestPrice: unknown, priceDates: unknown = base.priceDates) =>
    parseFundsIndexSnapshot({ ...base, priceDates, funds: [{ code: 'A', name: 'A', latestPrice }] }).funds[0]?.latestPrice;
  assert.deepEqual(read({ price: 3.8, date: '2026-12-03' }), { price: 3.8, date: '2026-12-03' });
  assert.deepEqual(read(3.8), { price: 3.8, date: '2026-12-03' });
  assert.deepEqual(read(0), { price: 0, date: '2026-12-03' });
  for (const bad of [undefined, null, 'x', Number.NaN, {}, { price: 1 }, { date: '2026-12-03' }, { price: null, date: '2026-12-03' }, { price: 1, date: '' }]) {
    assert.equal(read(bad), null, JSON.stringify(bad));
  }
  assert.equal(read(3.8, []), null);
  assert.equal(read(3.8, ['2026-12-02', '']), null);
  assert.equal(read(3.8, null), null);
});

test('an index fund has no history when the loader has none, fails or gives another length', () => {
  const index = { fetchedAt: NEWER, priceDates: ['2026-12-02', '2026-12-03'], funds: [{ code: 'A', name: 'A' }] };
  const history = (loader?: (code: string) => ArrayLike<number | null> | null) =>
    parseFundsIndexSnapshot(index, loader).funds[0]?.priceHistory;
  assert.deepEqual(history(), []);
  assert.deepEqual(history(() => null), []);
  assert.deepEqual(history(() => [1]), []);
  assert.deepEqual(history(() => [1, 2, 3]), []);
  assert.deepEqual(
    history(() => {
      throw new Error('no prices file');
    }),
    [],
  );
  assert.deepEqual(history(() => new Float64Array([1.5, Number.NaN])), [
    { date: '2026-12-02', price: 1.5 },
    { date: '2026-12-03', price: null },
  ]);
  assert.deepEqual(history(() => [null, 2]), [
    { date: '2026-12-02', price: null },
    { date: '2026-12-03', price: 2 },
  ]);
  // Malformed dates: no history, and the loader is never asked.
  let asked = 0;
  parseFundsIndexSnapshot({ ...index, priceDates: ['2026-12-02', ''] }, () => {
    asked++;
    return [1, 2];
  }).funds[0]?.priceHistory;
  assert.equal(asked, 0);
});

test('a malformed index is an InvalidFundsDataError naming the field', () => {
  const cases: [unknown, string][] = [
    ['{not json', '$'],
    [null, '$'],
    [[], '$'],
    [{ fetchedAt: NEWER, funds: {} }, 'funds'],
    [{ fetchedAt: 'yesterday', funds: [] }, 'fetchedAt'],
  ];
  for (const [raw, path] of cases) {
    assert.throws(
      () => parseFundsIndexSnapshot(raw, () => null),
      (error: unknown) => error instanceof InvalidFundsDataError && error.path === path,
      path,
    );
  }
  const skipped = parseFundsIndexSnapshot({ fetchedAt: NEWER, funds: [null, { code: 'A' }, { code: 'B', name: 'B' }] });
  assert.equal(skipped.funds.length, 1);
  assert.equal(skipped.skipped, 2);
});

// cache.ts and load.ts: ETags, the body as served, and no needless reads

class CountingStorage extends MemoryStorage {
  reads = 0;
  writes = 0;
  override async getItem(key: string): Promise<string | null> {
    this.reads++;
    return super.getItem(key);
  }
  override async setItem(key: string, value: string): Promise<void> {
    this.writes++;
    return super.setItem(key, value);
  }
}

type Answer = { status: number; body?: string; etag?: string | null };

/** Answers with the next of `answers` (the last repeats); a 304 body throws when read. */
function etagFetch(...answers: Answer[]): FetchLike & { headers: (Record<string, string> | undefined)[] } {
  const headers: (Record<string, string> | undefined)[] = [];
  const fn = async (_url: string, init: Parameters<FetchLike>[1]): Promise<FetchResponseLike> => {
    const answer = answers[Math.min(headers.length, answers.length - 1)] as Answer;
    headers.push(init.headers);
    return {
      ok: answer.status >= 200 && answer.status < 300,
      status: answer.status,
      text: async () => {
        if (answer.status === 304) throw new Error('a 304 body must not be read');
        return answer.body ?? '';
      },
      headers: { get: (name: string) => (name.toLowerCase() === 'etag' ? answer.etag ?? null : null) },
    };
  };
  return Object.assign(fn, { headers });
}

const ETAG = 'W/"funds-v1"';

test('a funds refresh saves the body as served with its ETag; the next one sends it and a 304 changes nothing', async () => {
  const storage = new CountingStorage();
  const body = JSON.stringify(fundsFixture(NEWER));
  const fetch = etagFetch({ status: 200, body, etag: ETAG }, { status: 304, etag: ETAG });
  const first = await refreshFundsWithEtag({ fetch, storage, now: () => new Date('2026-12-04T00:00:00Z') });
  assert.ok(first.ok && !first.notModified && first.saved);
  assert.equal(first.etag, ETAG);
  assert.equal(first.savedAt, '2026-12-04T00:00:00.000Z');
  assert.equal(first.snapshot.funds.length, 12);
  assert.equal(
    storage.items.get(FUNDS_CACHE_KEY),
    `{"savedAt":"2026-12-04T00:00:00.000Z","etag":${JSON.stringify(ETAG)},"raw":${body}}`,
  );
  const cached = await readCachedFunds(storage);
  assert.equal(cached?.etag, ETAG);
  assert.deepEqual(cached?.snapshot, first.snapshot);

  const reads = storage.reads;
  const writes = storage.writes;
  const second = await refreshFundsWithEtag({ fetch, storage }, { ifNoneMatch: ETAG, knownFetchedAt: NEWER });
  assert.deepEqual(second, { ok: true, notModified: true, etag: ETAG });
  assert.deepEqual(fetch.headers[1], { Accept: 'application/json', 'If-None-Match': ETAG });
  assert.equal(storage.reads, reads);
  assert.equal(storage.writes, writes);
});

test('fetchFundsConditional reads a 200 as the snapshot with the body as served', async () => {
  const body = JSON.stringify(fundsFixture());
  const result = await fetchFundsConditional({ fetch: etagFetch({ status: 200, body, etag: ETAG }), ifNoneMatch: '"old"' });
  assert.ok(result.kind === 'ok');
  assert.equal(result.rawJson, body);
  assert.equal(result.etag, ETAG);
  assert.equal(result.snapshot.funds.length, 12);
  assert.equal((result.raw as any).fundCount, 1078);
  await assert.rejects(fetchFundsConditional({ fetch: etagFetch({ status: 200, body: '<html>' }) }), InvalidFundsDataError);
  await assert.rejects(fetchFundsConditional({ fetch: etagFetch({ status: 404 }) }), /^HttpStatusError: The fund data server answered HTTP 404$/);
});

test('with the cached fetchedAt known, saving the 1.7 MB file neither reads nor parses the cache', async () => {
  const storage = new CountingStorage();
  storage.items.set(FUNDS_CACHE_KEY, JSON.stringify({ savedAt: 'x', raw: fundsFixture(NEWER) }));
  const older = fundsFixture(OLDER);
  const olderFetched = { raw: older, snapshot: parseFundsSnapshot(older) };
  assert.equal(await saveFundsIfNotOlder(storage, olderFetched, new Date(), { knownFetchedAt: NEWER }), false);
  assert.equal(await saveFundsIfNotOlder(storage, olderFetched, new Date(), { knownFetchedAt: OLDER }), true);
  assert.equal(await saveFundsIfNotOlder(storage, olderFetched, new Date(), { knownFetchedAt: null }), true);
  assert.equal(storage.reads, 0);
  assert.equal(storage.writes, 2);

  const refreshStorage = new CountingStorage();
  const outcome = await refreshFundsWithEtag(
    { fetch: etagFetch({ status: 200, body: JSON.stringify(older) }), storage: refreshStorage },
    { knownFetchedAt: NEWER },
  );
  assert.ok(outcome.ok && !outcome.notModified && !outcome.saved);
  assert.equal(refreshStorage.reads, 0);
  assert.equal(refreshStorage.writes, 0);
});

test('without a known fetchedAt, saving compares with exactly the entries the reader accepts', async () => {
  const cases: [string, boolean][] = [
    // A usable newer copy blocks an older fetch...
    [JSON.stringify({ savedAt: 'x', raw: fundsFixture(NEWER) }), false],
    [JSON.stringify({ savedAt: 'x', raw: { fetchedAt: NEWER, funds: [] } }), false],
    // ...and anything the reader rejects counts as no cache.
    [JSON.stringify({ savedAt: 'x', raw: { fetchedAt: NEWER, funds: 'no' } }), true],
    [JSON.stringify({ raw: fundsFixture(NEWER) }), true],
    [JSON.stringify({ savedAt: 'x', raw: { ...fundsFixture(NEWER), fetchedAt: 'later' } }), true],
    ['{not json', true],
    ['null', true],
  ];
  const older = fundsFixture(OLDER);
  for (const [text, saved] of cases) {
    const storage = new MemoryStorage();
    storage.items.set(FUNDS_CACHE_KEY, text);
    assert.equal((await readCachedFunds(storage)) === null, saved, text);
    assert.equal(await saveFundsIfNotOlder(storage, { raw: older, snapshot: parseFundsSnapshot(older) }), saved, text);
  }
});

test('an entry saved before ETags reads with none; parseCachedFundsEntry reads an entry synchronously', async () => {
  const storage = storageWith(fundsFixture(OLDER));
  const cached = await readCachedFunds(storage);
  assert.equal(cached?.etag, null);
  const entry = parseCachedFundsEntry(storage.items.get(FUNDS_CACHE_KEY) as string);
  assert.equal(entry?.savedAt, '2026-12-02T08:00:00.000Z');
  assert.equal(entry?.etag, null);
  assert.deepEqual(entry?.snapshot, cached?.snapshot);
  assert.equal(parseCachedFundsEntry(JSON.stringify({ savedAt: 'x', etag: ETAG, raw: fundsFixture() }))?.etag, ETAG);
  for (const bad of ['{not json', 'null', '[]', JSON.stringify({ raw: fundsFixture() }), JSON.stringify({ savedAt: 'x', raw: { funds: 'no' } })]) {
    assert.equal(parseCachedFundsEntry(bad), null, bad);
  }

  // Saving without the body as served writes what earlier versions wrote.
  const raw = fundsFixture();
  const plain = new MemoryStorage();
  await saveFundsIfNotOlder(plain, { raw, snapshot: parseFundsSnapshot(raw) }, new Date('2026-12-04T00:00:00Z'));
  assert.equal(plain.items.get(FUNDS_CACHE_KEY), JSON.stringify({ savedAt: '2026-12-04T00:00:00.000Z', raw }));
});

test('refreshFunds keeps its outcome shape, and a 304 it never asked for is an HttpStatusError', async () => {
  const outcome = await refreshFunds({ fetch: etagFetch({ status: 200, body: JSON.stringify(fundsFixture()), etag: ETAG }), storage: new MemoryStorage() });
  assert.ok(outcome.ok);
  assert.deepEqual(Object.keys(outcome).sort(), ['ok', 'saved', 'snapshot']);
  const unasked = await refreshFunds({ fetch: etagFetch({ status: 304 }), storage: new MemoryStorage() });
  assert.ok(!unasked.ok && unasked.error instanceof HttpStatusError && unasked.error.status === 304);
  const snapshot: FundsSnapshot | null = (await loadCachedFunds({ storage: new MemoryStorage() }))?.snapshot ?? null;
  assert.equal(snapshot, null);
});
