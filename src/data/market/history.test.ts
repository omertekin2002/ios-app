import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import type { KeyValueStorage } from './cache.ts';
import {
  historyCacheKey,
  historyUrl,
  isOlderHistory,
  loadCachedHistory,
  parseCachedHistoryEntry,
  readCachedHistory,
  refreshHistory,
  refreshHistoryWithEtag,
  saveHistoryIfNotOlder,
  toHistoryLoadError,
} from './history-load.ts';
import {
  InvalidHistoryDataError,
  latestHistoryDate,
  parseMarketHistory,
  UnsupportedHistorySchemaError,
} from './history.ts';
import { HttpStatusError, NetworkError, type FetchLike } from '../http.ts';

/** A fresh copy of the trimmed real USD/TRY archive (8 days, 3 contracts). */
function fixture(): any {
  return JSON.parse(readFileSync(new URL('./fixtures/history.USDTRY.trimmed.json', import.meta.url), 'utf8'));
}

class MemoryStorage implements KeyValueStorage {
  readonly items = new Map<string, string>();
  refuseWrites = false;
  async getItem(key: string): Promise<string | null> {
    return this.items.get(key) ?? null;
  }
  async setItem(key: string, value: string): Promise<void> {
    if (this.refuseWrites) throw new Error('QuotaExceededError');
    this.items.set(key, value);
  }
}

/** A fetch that answers with `body` (JSON-encoded unless a string) and records the URLs it got. */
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

const failingFetch: FetchLike = async () => {
  throw new TypeError('Failed to fetch');
};

// --- reader ---

test('reads the trimmed real archive: every day, in date order, each market read as published', () => {
  const history = parseMarketHistory(fixture(), 'USDTRY');
  assert.equal(history.market, 'USDTRY');
  assert.equal(history.skipped, 0);
  assert.deepEqual(
    history.days.map((day) => day.date),
    ['2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13', '2026-11-16', '2026-11-17', '2026-11-18', '2026-12-01'],
  );
  const first = history.days[0];
  assert.equal(first?.marketDate, '2026-11-11');
  assert.equal(first?.generatedAt, '2026-11-11T02:33:23+03:00');
  assert.equal(first?.market.key, 'USDTRY');
  assert.equal(first?.market.contracts[0]?.symbol, 'USDTRYZ2026');
  assert.equal(first?.market.contracts[0]?.annualizedYieldPercent, 33.75465962104045);
  // A null yield stays null.
  const nov17 = history.days.find((day) => day.date === '2026-11-17');
  assert.equal(nov17?.market.contracts.find((c) => c.symbol === 'USDTRYK2027')?.annualizedYieldPercent, null);
  assert.equal(latestHistoryDate(history), '2026-12-01');
});

test('keeps days in date order whatever order the file lists them in', () => {
  const raw = fixture();
  raw.days.reverse();
  const history = parseMarketHistory(raw, 'USDTRY');
  assert.deepEqual(
    history.days.map((day) => day.date),
    [...history.days.map((day) => day.date)].sort(),
  );
  assert.equal(history.days[0]?.date, '2026-11-10');
});

test('a file schema_version other than 1 is a typed error', () => {
  for (const version of [2, 0, '1', null, undefined]) {
    const raw = fixture();
    raw.schema_version = version;
    assert.throws(() => parseMarketHistory(raw, 'USDTRY'), (error) => {
      assert.ok(error instanceof UnsupportedHistorySchemaError);
      assert.equal(error.version, version);
      return true;
    });
  }
});

test('a malformed top level, or a file for another market, is an invalid-data error', () => {
  assert.throws(() => parseMarketHistory([], 'USDTRY'), InvalidHistoryDataError);
  assert.throws(() => parseMarketHistory(null, 'USDTRY'), InvalidHistoryDataError);
  assert.throws(() => parseMarketHistory(fixture(), 'EURTRY'), (error) => {
    assert.ok(error instanceof InvalidHistoryDataError);
    assert.equal(error.path, 'market');
    return true;
  });
  const noDays = fixture();
  noDays.days = {};
  assert.throws(() => parseMarketHistory(noDays, 'USDTRY'), InvalidHistoryDataError);
});

test('a malformed day is skipped and counted, never fatal; the rest still read', () => {
  const raw = fixture();
  raw.days[1].market.contracts[0].annualized_yield_percent = 'high'; // fails the market reader
  raw.days[2].schema_version = 5; // a day in another snapshot schema
  raw.days[3].market.key = 'EURTRY'; // a day for another market
  raw.days[4].date = '16 Nov'; // not an ISO date
  raw.days.push('not a day');
  const history = parseMarketHistory(raw, 'USDTRY');
  assert.equal(history.skipped, 5);
  assert.deepEqual(
    history.days.map((day) => day.date),
    ['2026-11-10', '2026-11-17', '2026-11-18', '2026-12-01'],
  );
});

test('an archive with no days reads as empty', () => {
  const history = parseMarketHistory({ schema_version: 1, market: 'EURTRY', days: [] }, 'EURTRY');
  assert.deepEqual(history.days, []);
  assert.equal(latestHistoryDate(history), null);
});

// --- fetch and refresh ---

test('fetches the market’s archive from futuresyield’s Pages site and caches it under its own key', async () => {
  assert.equal(historyUrl('USDTRY'), 'https://omertekin2002.github.io/futuresyield/data/history/markets/USDTRY.json');
  assert.equal(historyCacheKey('USDTRY'), 'vade.history.USDTRY.v1');
  const fetch = fakeFetch(fixture());
  const storage = new MemoryStorage();
  const outcome = await refreshHistory({ fetch, storage, now: () => new Date('2026-12-02T08:00:00Z') }, 'USDTRY');
  assert.deepEqual(fetch.urls, [historyUrl('USDTRY')]);
  assert.equal(outcome.ok, true);
  assert.equal(outcome.ok && outcome.saved, true);
  assert.equal(outcome.ok && outcome.snapshot.days.length, 8);
  assert.deepEqual([...storage.items.keys()], ['vade.history.USDTRY.v1']);
  const cached = await loadCachedHistory({ storage }, 'USDTRY');
  assert.equal(cached?.savedAt, '2026-12-02T08:00:00.000Z');
  assert.equal(cached?.snapshot.days.length, 8);
  // Another market's cache is separate.
  assert.equal(await readCachedHistory(storage, 'EURTRY'), null);
});

test('a refresh reports typed errors and never throws', async () => {
  const storage = new MemoryStorage();
  const offline = await refreshHistory({ fetch: failingFetch, storage }, 'USDTRY');
  assert.ok(!offline.ok && offline.error instanceof NetworkError);

  const notFound = await refreshHistory({ fetch: fakeFetch('Not found', 404), storage }, 'USDTRY');
  assert.ok(!notFound.ok && notFound.error instanceof HttpStatusError && notFound.error.status === 404);

  const html = await refreshHistory({ fetch: fakeFetch('<html>'), storage }, 'USDTRY');
  assert.ok(!html.ok && html.error instanceof InvalidHistoryDataError);

  const raw = fixture();
  raw.schema_version = 2;
  const future = await refreshHistory({ fetch: fakeFetch(raw), storage }, 'USDTRY');
  assert.ok(!future.ok && future.error instanceof UnsupportedHistorySchemaError);

  assert.equal(storage.items.size, 0);
  assert.ok(toHistoryLoadError('boom') instanceof NetworkError);
});

// --- cache ---

test('the cache round-trips; a missing, corrupt or unreadable entry reads as none', async () => {
  const storage = new MemoryStorage();
  assert.equal(await readCachedHistory(storage, 'USDTRY'), null);
  const raw = fixture();
  assert.equal(await saveHistoryIfNotOlder(storage, { raw, history: parseMarketHistory(raw, 'USDTRY') }), true);
  assert.equal((await readCachedHistory(storage, 'USDTRY'))?.snapshot.days.length, 8);

  storage.items.set(historyCacheKey('USDTRY'), '{not json');
  assert.equal(await readCachedHistory(storage, 'USDTRY'), null);
  storage.items.set(historyCacheKey('USDTRY'), JSON.stringify({ savedAt: 1, raw }));
  assert.equal(await readCachedHistory(storage, 'USDTRY'), null);
  storage.items.set(historyCacheKey('USDTRY'), JSON.stringify({ savedAt: 'x', raw: { ...raw, schema_version: 9 } }));
  assert.equal(await readCachedHistory(storage, 'USDTRY'), null);

  const broken: KeyValueStorage = {
    getItem: async () => {
      throw new Error('unreadable');
    },
    setItem: async () => {},
  };
  assert.equal(await readCachedHistory(broken, 'USDTRY'), null);
});

test('a refused write is tolerated: the refresh still succeeds, unsaved', async () => {
  const storage = new MemoryStorage();
  storage.refuseWrites = true;
  const outcome = await refreshHistory({ fetch: fakeFetch(fixture()), storage }, 'USDTRY');
  assert.equal(outcome.ok, true);
  assert.equal(outcome.ok && outcome.saved, false);
});

test('an archive ending on an earlier day never replaces a newer cached one', async () => {
  const storage = new MemoryStorage();
  const newer = fixture();
  await saveHistoryIfNotOlder(storage, { raw: newer, history: parseMarketHistory(newer, 'USDTRY') });
  const older = fixture();
  older.days.pop(); // ends on 18 Nov instead of 1 Dec
  const olderHistory = parseMarketHistory(older, 'USDTRY');
  assert.equal(isOlderHistory(olderHistory, parseMarketHistory(newer, 'USDTRY')), true);
  assert.equal(await saveHistoryIfNotOlder(storage, { raw: older, history: olderHistory }), false);
  assert.equal(latestHistoryDate((await readCachedHistory(storage, 'USDTRY'))!.snapshot), '2026-12-01');
});

test('conditional refresh caches the body as served with its ETag and honors HTTP 304', async () => {
  const storage = new MemoryStorage();
  const body = JSON.stringify(fixture());
  const seenHeaders: Array<Record<string, string> | undefined> = [];
  let status = 200;
  let responseEtag: string | null = '"hist-v1"';
  const fetch: FetchLike = async (_url, init) => {
    seenHeaders.push(init.headers);
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => (status === 304 ? '' : body),
      headers: { get: (name) => (name.toLowerCase() === 'etag' ? responseEtag : null) },
    };
  };

  const first = await refreshHistoryWithEtag(
    { fetch, storage, now: () => new Date('2026-12-02T08:00:00Z') },
    'USDTRY',
    { knownLatestDate: null },
  );
  assert.equal(first.ok && !first.notModified && first.saved, true);
  assert.equal(first.ok && first.etag, '"hist-v1"');

  const stored = storage.items.get(historyCacheKey('USDTRY'))!;
  const parsed = parseCachedHistoryEntry(stored, 'USDTRY');
  assert.equal(parsed?.etag, '"hist-v1"');
  assert.equal(parsed?.snapshot.days.length, 8);

  status = 304;
  const second = await refreshHistoryWithEtag({ fetch, storage }, 'USDTRY', {
    ifNoneMatch: '"hist-v1"',
    knownLatestDate: '2026-12-01',
  });
  assert.deepEqual(second, { ok: true, notModified: true, etag: '"hist-v1"' });
  assert.equal(seenHeaders[1]?.['If-None-Match'], '"hist-v1"');
  assert.equal(storage.items.get(historyCacheKey('USDTRY')), stored);

  // Unsolicited 304 from plain refreshHistory is still an HttpStatusError.
  const unsolicited = await refreshHistory({ fetch, storage }, 'USDTRY');
  assert.ok(!unsolicited.ok && unsolicited.error instanceof HttpStatusError && unsolicited.error.status === 304);
});

test('saveHistoryIfNotOlder with knownLatestDate skips reading the cache and blocks older archives', async () => {
  let reads = 0;
  const items = new Map<string, string>();
  const storage: KeyValueStorage = {
    getItem: async (key) => {
      reads += 1;
      return items.get(key) ?? null;
    },
    setItem: async (key, value) => {
      items.set(key, value);
    },
  };
  const older = fixture();
  older.days.pop();
  const olderHistory = parseMarketHistory(older, 'USDTRY');

  assert.equal(
    await saveHistoryIfNotOlder(storage, { raw: older, history: olderHistory }, new Date('2026-12-02T08:00:00Z'), {
      knownLatestDate: '2026-12-01',
    }),
    false,
  );
  assert.equal(reads, 0);
  assert.equal(items.size, 0);

  const newer = fixture();
  assert.equal(
    await saveHistoryIfNotOlder(
      storage,
      { raw: newer, rawJson: JSON.stringify(newer), history: parseMarketHistory(newer, 'USDTRY'), etag: '"v2"' },
      new Date('2026-12-02T08:00:00Z'),
      { knownLatestDate: '2026-11-18' },
    ),
    true,
  );
  assert.equal(reads, 0);
  assert.equal(parseCachedHistoryEntry(items.get(historyCacheKey('USDTRY'))!, 'USDTRY')?.etag, '"v2"');
});

test("reads an archived day's spot_trend as the live file's, leniently: a broken one reads as null", () => {
  const raw = fixture();
  const first = parseMarketHistory(raw, 'USDTRY').days[0]!;
  assert.equal(first.market.spotTrend?.lookbackDays, raw.days[0].market.spot_trend.lookback_days);
  assert.deepEqual(first.market.spotTrend?.windows, []);

  raw.days[0].market.spot_trend = { lookback_days: 'thirty' };
  raw.days[1].market.spot_trend = null;
  const days = parseMarketHistory(raw, 'USDTRY').days;
  assert.equal(days.length, raw.days.length);
  assert.equal(days[0]!.market.spotTrend, null);
  assert.equal(days[1]!.market.spotTrend, null);
  assert.deepEqual(days[0]!.market.contracts, first.market.contracts);
});
