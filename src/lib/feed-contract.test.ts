import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import type { FetchLike } from '../data/http.ts';
import { FUNDS_URL } from '../data/funds/fetch.ts';
import { MARKET_URL } from '../data/market/fetch.ts';
import { historyUrl } from '../data/market/history-load.ts';
import {
  checkFeeds,
  checkFundsFeed,
  checkHistoryFeed,
  checkMarketFeed,
  COVERAGE_FLOORS,
  formatReports,
  FUNDS_FEED,
  historyFeed,
  MARKET_FEED,
  MAX_HISTORY_BYTES,
  MIN_FUNDS,
  MIN_HISTORY_DAYS,
  REQUIRED_MARKETS,
  SPOT_TREND_MARKETS,
  type FeedReport,
} from './feed-contract.ts';

const NOW = new Date('2026-12-04T12:00:00Z');
/** The trimmed fixture has 12 funds, so the fund minimum is lowered for it. */
const FIXTURE_MIN = 12;
/** The trimmed history fixture has 8 days, so the day minimum is lowered for it. */
const HISTORY_FIXTURE_DAYS = 8;

function marketFixture(): any {
  return JSON.parse(readFileSync(new URL('../data/market/fixtures/market.v4.json', import.meta.url), 'utf8'));
}

function fundsFixture(): any {
  return JSON.parse(readFileSync(new URL('../data/funds/fixtures/funds.trimmed.json', import.meta.url), 'utf8'));
}

/**
 * The trimmed real USD/TRY archive (8 days; see `history.test.ts`), relabelled as `marketKey`'s so
 * one fixture stands in for each market's file.
 */
function historyFixture(marketKey = 'USDTRY'): any {
  const raw = JSON.parse(readFileSync(new URL('../data/market/fixtures/history.USDTRY.trimmed.json', import.meta.url), 'utf8'));
  raw.market = marketKey;
  for (const day of raw.days) day.market.key = marketKey;
  return raw;
}

/** The fixture's latest day (2026-12-01). */
function latestDay(raw: any): any {
  return raw.days.at(-1);
}

function checkHistory(raw: unknown, marketKey = 'USDTRY'): FeedReport {
  return checkHistoryFeed(raw, marketKey, { minDays: HISTORY_FIXTURE_DAYS, now: NOW });
}

function checkFunds(raw: unknown): FeedReport {
  return checkFundsFeed(raw, { minFunds: FIXTURE_MIN, now: NOW });
}

function assertProblem(report: FeedReport, pattern: RegExp): void {
  assert.ok(
    report.problems.some((problem) => pattern.test(problem)),
    `expected a problem matching ${pattern}, got ${JSON.stringify(report.problems)}`,
  );
}

test('the committed market fixture fits the app', () => {
  const report = checkMarketFeed(marketFixture(), NOW);
  assert.equal(report.feed, MARKET_FEED);
  assert.deepEqual(report.problems, []);
  assert.ok(report.notes.some((note) => note.startsWith('schema_version 4, generated_at ')));
  assert.ok(report.notes.includes('USDTRY: 16 contracts, 16 with an annual yield'));
  assert.ok(report.notes.includes('USDTRY: spot pace 22.17994923529769% / yr over a 180-day lookback (highest_daily_factor), 3 windows'));
});

test("market: USD/TRY's spot pace must stay readable, though the app reads it leniently", () => {
  assert.deepEqual(SPOT_TREND_MARKETS, ['USDTRY']);

  const absent = marketFixture();
  delete absent.markets.USDTRY.spot_trend;
  assert.deepEqual(checkMarketFeed(absent, NOW).problems, [
    'market USDTRY publishes no spot_trend, so its Past pace section is hidden',
  ]);
  const nulled = marketFixture();
  nulled.markets.USDTRY.spot_trend = null;
  assert.equal(checkMarketFeed(nulled, NOW).problems.length, 1);

  const retyped = marketFixture();
  retyped.markets.USDTRY.spot_trend.annualized_percent = '22.18';
  assertProblem(checkMarketFeed(retyped, NOW), /market USDTRY publishes a spot_trend the app can't read/);

  const window = marketFixture();
  window.markets.USDTRY.spot_trend.windows[1].start_spot = null;
  assert.deepEqual(checkMarketFeed(window, NOW).problems, [
    "market USDTRY: the app can't read measured spot_trend window 1 (180-day lookback)",
  ]);

  // A window futuresyield couldn't measure is listed as a placeholder; the app skipping it is fine.
  const unmeasured = marketFixture();
  unmeasured.markets.USDTRY.spot_trend.windows[0] = { lookback_days: 365, daily_factor: null };
  assert.deepEqual(checkMarketFeed(unmeasured, NOW).problems, []);
  unmeasured.markets.USDTRY.spot_trend.windows[1].end_spot = 'n/a';
  assert.deepEqual(checkMarketFeed(unmeasured, NOW).problems, [
    "market USDTRY: the app can't read measured spot_trend window 1 (180-day lookback)",
  ]);

  // A placeholder the reader keeps can't hide a measured window it skips.
  const masked = marketFixture();
  masked.markets.USDTRY.spot_trend.windows[0].daily_factor = null;
  masked.markets.USDTRY.spot_trend.windows[2].start_date = '2026-02-30';
  assert.deepEqual(checkMarketFeed(masked, NOW).problems, [
    "market USDTRY: the app can't read measured spot_trend window 2 (30-day lookback)",
  ]);

  // An older trend without windows still fits.
  const older = marketFixture();
  delete older.markets.USDTRY.spot_trend.windows;
  assert.deepEqual(checkMarketFeed(older, NOW).problems, []);
});

test('market: another market may publish no spot pace, but one it publishes must be readable', () => {
  const raw = marketFixture();
  assert.equal(raw.markets.EURTRY.spot_trend, null);
  delete raw.markets.XAUTRY.spot_trend;
  assert.deepEqual(checkMarketFeed(raw, NOW).problems, []);

  raw.markets.EURTRY.spot_trend = { lookback_days: 30 };
  assertProblem(checkMarketFeed(raw, NOW), /market EURTRY publishes a spot_trend the app can't read/);
});

test('the committed funds fixture fits the app with the minimum lowered for its 12 funds', () => {
  const report = checkFunds(fundsFixture());
  assert.equal(report.feed, FUNDS_FEED);
  assert.deepEqual(report.problems, []);
  assert.ok(report.notes.includes('12 funds read, 0 of 12 entries skipped'));
  assert.ok(report.notes.includes('fetchedAt 2026-12-03T07:15:32Z (28.7 h ago)'));
});

test('the funds fixture fails the default minimum, which is meant for the live file', () => {
  const report = checkFundsFeed(fundsFixture(), { now: NOW });
  assertProblem(report, new RegExp(`only 12 funds read; expected at least ${MIN_FUNDS}`));
});

test('market: schema_version 5 is reported as an unsupported schema', () => {
  const raw = marketFixture();
  raw.schema_version = 5;
  const report = checkMarketFeed(raw, NOW);
  assert.equal(report.problems.length, 1);
  assertProblem(report, /schema_version 5 is not the supported one/);
});

test('market: a market listed in market_order but missing from markets is reported', () => {
  const raw = marketFixture();
  delete raw.markets.EURTRY;
  assertProblem(checkMarketFeed(raw, NOW), /market_order\[1\].*must be a key of markets.*EURTRY/);
});

test('market: a required market dropped from both markets and market_order is reported', () => {
  const raw = marketFixture();
  delete raw.markets.XAUTRY;
  raw.market_order = raw.market_order.filter((key: string) => key !== 'XAUTRY');
  const report = checkMarketFeed(raw, NOW);
  assert.deepEqual(report.problems, ['market XAUTRY is missing from markets']);
});

test('market: a required market missing only from market_order is reported', () => {
  const raw = marketFixture();
  raw.market_order = ['USDTRY', 'XAUTRY'];
  assert.deepEqual(checkMarketFeed(raw, NOW).problems, ['market EURTRY is missing from market_order']);
});

test('market: a market with no contracts is reported', () => {
  const raw = marketFixture();
  raw.markets.EURTRY.contracts = [];
  assertProblem(checkMarketFeed(raw, NOW), /markets\.EURTRY\.contracts: must be a non-empty list/);
});

test('market: a market with no published annual yield is reported', () => {
  const raw = marketFixture();
  for (const contract of raw.markets.XAUTRY.contracts) contract.annualized_yield_percent = null;
  assert.deepEqual(checkMarketFeed(raw, NOW).problems, [
    'market XAUTRY has no contract with a published annual yield (annualized_yield_percent)',
  ]);
});

test('market: a renamed contract field is reported with its path', () => {
  const raw = marketFixture();
  for (const contract of raw.markets.USDTRY.contracts) {
    contract.yield = contract.annualized_yield_percent;
    delete contract.annualized_yield_percent;
  }
  assertProblem(checkMarketFeed(raw, NOW), /markets\.USDTRY\.contracts\[0\]\.annualized_yield_percent/);
});

test('funds: funds that is not a list is reported', () => {
  const raw = fundsFixture();
  raw.funds = { AAL: raw.funds[0] };
  const report = checkFunds(raw);
  assert.equal(report.problems.length, 1);
  assertProblem(report, /the app's reader rejects it: Invalid fund data at funds: must be a list/);
});

test('funds: every fund\'s returns renamed is reported as missing return coverage', () => {
  const raw = fundsFixture();
  for (const fund of raw.funds) {
    fund.ret = fund.returns;
    delete fund.returns;
  }
  const report = checkFunds(raw);
  assertProblem(report, /only 0 of 12 funds \(0\.0%\) have a 1-month return/);
  assertProblem(report, /only 0 of 12 funds \(0\.0%\) have a 1-year return/);
  assert.equal(report.problems.length, 2);
});

test('funds: every fund\'s prices removed is reported as missing price coverage', () => {
  const raw = fundsFixture();
  for (const fund of raw.funds) delete fund.prices;
  const report = checkFunds(raw);
  assertProblem(report, /have a latest price/);
  assertProblem(report, /have a price chart \(2\+ published prices\)/);
  assert.equal(report.problems.length, 2);
});

test('funds: every historical price nulled is reported, even with the latest price kept', () => {
  const raw = fundsFixture();
  for (const fund of raw.funds) fund.prices = fund.prices.map((price: unknown, i: number, all: unknown[]) => (i === all.length - 1 ? price : null));
  const report = checkFunds(raw);
  assert.deepEqual(report.problems, [
    'only 0 of 12 funds (0.0%) have a price chart (2+ published prices); expected at least 90.0% (a renamed or removed field reads as missing)',
  ]);
});

test('funds: priceDates removed is reported, since no price can be dated', () => {
  const raw = fundsFixture();
  delete raw.priceDates;
  assertProblem(checkFunds(raw), /have a price chart \(2\+ published prices\)/);
});

test('funds: most funds missing code is reported as skipped entries and too few funds', () => {
  const raw = fundsFixture();
  for (const fund of raw.funds.slice(0, 9)) delete fund.code;
  const report = checkFunds(raw);
  assertProblem(report, /9 of 12 entries \(75\.0%\) were skipped for having no string code or name/);
  assertProblem(report, /only 3 funds read; expected at least 12/);
});

test('funds: one skipped entry in a large file is within the allowed share', () => {
  const raw = fundsFixture();
  const funds = [];
  for (let i = 0; i < 100; i++) funds.push(...raw.funds.map((fund: any) => ({ ...fund, code: `${fund.code}${i}` })));
  funds[0] = { name: 'No code' };
  raw.funds = funds;
  const report = checkFundsFeed(raw, { minFunds: 1000, now: NOW });
  assert.deepEqual(report.problems, []);
  assert.ok(report.notes.includes('1199 funds read, 1 of 1200 entries skipped'));
});

test('funds: every coverage field has a note with its count and floor', () => {
  const report = checkFunds(fundsFixture());
  for (const field of Object.keys(COVERAGE_FLOORS)) {
    assert.ok(report.notes.some((note) => note.startsWith(`${field}: `)), `no note for ${field}`);
  }
  assert.ok(report.notes.includes('risk class: 10 of 12 (83.3%, floor 70.0%)'));
});

test('a stale file is not a problem', () => {
  const later = new Date('2027-03-01T00:00:00Z');
  assert.deepEqual(checkMarketFeed(marketFixture(), later).problems, []);
  const report = checkFundsFeed(fundsFixture(), { minFunds: FIXTURE_MIN, now: later });
  assert.deepEqual(report.problems, []);
  assert.ok(report.notes.some((note) => /days ago/.test(note)));
});

test('the committed history fixture fits the app with the day minimum lowered for its 8 days', () => {
  const report = checkHistory(historyFixture());
  assert.equal(report.feed, 'history/USDTRY.json');
  assert.deepEqual(report.problems, []);
  assert.deepEqual(report.notes, [
    '8 archived days read, 0 of 8 skipped',
    'sessions 2026-11-10 to 2026-12-01 (latest generated_at 2026-12-01T23:20:51+03:00, 2.7 days ago)',
    '2 of 8 closes have a date other than their market_date (left out of yield charts)',
    '3 contracts on the latest day',
  ]);
});

test('history: the fixture fails the default day minimum, which is meant for the live archive', () => {
  const report = checkHistoryFeed(historyFixture(), 'USDTRY', { now: NOW });
  assert.deepEqual(report.problems, [`only 8 archived days read; expected at least ${MIN_HISTORY_DAYS}`]);
});

test('history: a file schema_version other than 1 is reported as an unsupported schema', () => {
  const raw = historyFixture();
  raw.schema_version = 2;
  const report = checkHistory(raw);
  assert.equal(report.problems.length, 1);
  assertProblem(report, /^the app's reader rejects it: schema_version 2 is not the supported one/);
});

test('history: a file for another market is reported as rejected by the reader', () => {
  const report = checkHistory(historyFixture('EURTRY'), 'USDTRY');
  assert.deepEqual(report.problems, [
    'the app\'s reader rejects it: Invalid history archive at market: must be "USDTRY", got "EURTRY"',
  ]);
});

test('history: days that are not a list are reported as rejected by the reader', () => {
  const raw = historyFixture();
  raw.days = {};
  assert.deepEqual(checkHistory(raw).problems, ["the app's reader rejects it: Invalid history archive at days: must be a list"]);
});

test('history: too few readable days is reported', () => {
  const raw = historyFixture();
  raw.days = raw.days.slice(-5);
  assert.deepEqual(checkHistory(raw).problems, ['only 5 archived days read; expected at least 8']);
});

test('history: a field renamed inside every archived day is reported as skipped days, not passed', () => {
  const raw = historyFixture();
  for (const day of raw.days) {
    day.session_date = day.date;
    delete day.date;
  }
  const report = checkHistory(raw);
  assert.deepEqual(report.problems, [
    'only 0 archived days read; expected at least 8',
    "8 of 8 archived days (100.0%) were skipped because the app's reader can't read them; at most 2.0% may be",
  ]);
  assert.ok(report.notes.includes('0 archived days read, 8 of 8 skipped'));
});

test('history: one skipped day out of eight is more than the allowed share', () => {
  const raw = historyFixture();
  raw.days[2].market.contracts = 'renamed';
  const report = checkHistoryFeed(raw, 'USDTRY', { minDays: 7, now: NOW });
  assert.deepEqual(report.problems, [
    "1 of 8 archived days (12.5%) were skipped because the app's reader can't read them; at most 2.0% may be",
  ]);
});

test('history: no published annual yield on the latest day is reported', () => {
  const raw = historyFixture();
  for (const contract of latestDay(raw).market.contracts) contract.annualized_yield_percent = null;
  assert.deepEqual(checkHistory(raw).problems, [
    'the latest day (2026-12-01) has no contract with a published annual yield (annualized_yield_percent)',
  ]);
});

test('history: no published last price on the latest day is reported', () => {
  const raw = historyFixture();
  for (const contract of latestDay(raw).market.contracts) contract.last = null;
  assert.deepEqual(checkHistory(raw).problems, [
    'the latest day (2026-12-01) has no contract with a published last price (last)',
  ]);
});

test('history: no contract on the latest day with a chartable yield or price series is reported', () => {
  const raw = historyFixture();
  // Only the contract first listed that day: one close each, so neither chart can draw.
  const latest = latestDay(raw);
  latest.market.contracts = latest.market.contracts.filter((contract: any) => contract.symbol === 'USDTRYH2028');
  assert.deepEqual(checkHistory(raw).problems, [
    'no contract listed on the latest day (2026-12-01) has two or more published annual yields, so no Yield history chart can draw',
    'no contract listed on the latest day (2026-12-01) has two or more published last prices, so no Price history chart can draw',
  ]);
});

test('history: yields published only on the latest day leave no Yield history chart, while prices still chart', () => {
  const raw = historyFixture();
  for (const day of raw.days.slice(0, -1)) {
    for (const contract of day.market.contracts) contract.annualized_yield_percent = null;
  }
  assert.deepEqual(checkHistory(raw).problems, [
    'no contract listed on the latest day (2026-12-01) has two or more published annual yields, so no Yield history chart can draw',
  ]);
});

test('history: a stale archive is a note, not a problem', () => {
  const report = checkHistoryFeed(historyFixture(), 'USDTRY', { minDays: HISTORY_FIXTURE_DAYS, now: new Date('2027-03-01T00:00:00Z') });
  assert.deepEqual(report.problems, []);
  assert.ok(report.notes.some((note) => /^sessions 2026-11-10 to 2026-12-01 \(.*days ago\)$/.test(note)));
});

function fakeFetch(responses: Record<string, unknown>): FetchLike & { urls: string[] } {
  const urls: string[] = [];
  const fn: FetchLike = async (url) => {
    urls.push(url);
    const body = responses[url];
    if (body instanceof Error) throw body;
    if (typeof body === 'number') return { ok: false, status: body, text: async () => '' };
    if (body === undefined) throw new Error(`unexpected URL ${url}`);
    return { ok: true, status: 200, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) };
  };
  return Object.assign(fn, { urls });
}

/** Each required market's archive at the app's URL, answered from the relabelled fixture. */
function liveHistories(): Record<string, unknown> {
  return Object.fromEntries(REQUIRED_MARKETS.map((key) => [historyUrl(key), historyFixture(key)]));
}

/** Every live URL answered with good data. */
function liveFeeds(): Record<string, unknown> {
  return { [MARKET_URL]: marketFixture(), [FUNDS_URL]: fundsFixture(), ...liveHistories() };
}

const fixtureLimits = { minFunds: FIXTURE_MIN, minHistoryDays: HISTORY_FIXTURE_DAYS, now: () => NOW };

test('checkFeeds downloads every live URL, the three history archives included, and passes on good data', async () => {
  const fetch = fakeFetch(liveFeeds());
  const reports = await checkFeeds({ fetch, ...fixtureLimits });
  assert.deepEqual(fetch.urls.sort(), [FUNDS_URL, MARKET_URL, ...REQUIRED_MARKETS.map(historyUrl)].sort());
  assert.deepEqual(reports.map((report) => [report.feed, report.problems]), [
    [MARKET_FEED, []],
    [FUNDS_FEED, []],
    ['history/USDTRY.json', []],
    ['history/EURTRY.json', []],
    ['history/XAUTRY.json', []],
  ]);
  assert.equal(reports[0]?.notes[0], `from ${MARKET_URL}`);
  assert.match(
    formatReports(reports),
    /market\.json: OK[\s\S]*funds\.json: OK[\s\S]*history\/USDTRY\.json: OK[\s\S]*history\/XAUTRY\.json: OK[\s\S]*Every feed fits the app\.$/,
  );
});

test('checkFeeds notes each archive\'s URL and its size as served', async () => {
  const responses = liveFeeds();
  // Pretty-printed with a non-ASCII character, so a re-serialization or a character count would differ.
  const raw = historyFixture('EURTRY');
  latestDay(raw).market.pair = 'EUR/TRY €';
  const body = JSON.stringify(raw, null, 2);
  responses[historyUrl('EURTRY')] = body;
  const reports = await checkFeeds({ fetch: fakeFetch(responses), ...fixtureLimits });
  const report = reports.find((candidate) => candidate.feed === historyFeed('EURTRY')) as FeedReport;
  assert.deepEqual(report.problems, []);
  assert.deepEqual(report.notes.slice(0, 2), [
    `from ${historyUrl('EURTRY')}`,
    `size ${Buffer.byteLength(body, 'utf8')} bytes (ceiling ${MAX_HISTORY_BYTES})`,
  ]);
  assert.notEqual(Buffer.byteLength(body, 'utf8'), JSON.stringify(raw).length);
});

test('checkFeeds reports an archive larger than the size ceiling', async () => {
  const body = JSON.stringify(historyFixture());
  const bytes = Buffer.byteLength(body, 'utf8');
  const responses = { ...liveFeeds(), [historyUrl('USDTRY')]: body };
  const reports = await checkFeeds({ fetch: fakeFetch(responses), ...fixtureLimits, maxHistoryBytes: bytes - 1 });
  const report = reports.find((candidate) => candidate.feed === historyFeed('USDTRY')) as FeedReport;
  assert.deepEqual(report.problems, [
    `the file is ${bytes} bytes, more than the ${bytes - 1}-byte ceiling; the app downloads and caches the whole archive when a contract opens`,
  ]);
  // The same file at exactly the ceiling passes.
  const atCeiling = await checkFeeds({ fetch: fakeFetch(responses), ...fixtureLimits, maxHistoryBytes: bytes });
  assert.deepEqual(atCeiling.flatMap((candidate) => candidate.problems), []);
});

test('checkFeeds still checks the size of an archive the reader rejects', async () => {
  const raw = historyFixture();
  raw.schema_version = 2;
  const responses = { ...liveFeeds(), [historyUrl('USDTRY')]: raw };
  const reports = await checkFeeds({ fetch: fakeFetch(responses), ...fixtureLimits, maxHistoryBytes: 100 });
  const report = reports.find((candidate) => candidate.feed === historyFeed('USDTRY')) as FeedReport;
  assert.equal(report.problems.length, 2);
  assertProblem(report, /^the app's reader rejects it: schema_version 2 is not the supported one/);
  assertProblem(report, /^the file is \d+ bytes, more than the 100-byte ceiling/);
});

test('checkFeeds names the feed and the download error: HTTP status and network', async () => {
  const fetch = fakeFetch({ ...liveHistories(), [MARKET_URL]: 404, [FUNDS_URL]: new TypeError('fetch failed') });
  const reports = await checkFeeds({ fetch, ...fixtureLimits });
  assert.deepEqual(reports.slice(0, 2).map((report) => [report.feed, report.problems]), [
    [MARKET_FEED, ['download failed (HTTP 404): The market data server answered HTTP 404']],
    [FUNDS_FEED, ['download failed (network error): Could not reach the fund data: fetch failed']],
  ]);
  const text = formatReports(reports);
  assert.match(text, /market\.json: FAILED \(1 problem\)\n  ✗ download failed \(HTTP 404\)/);
  assert.match(text, /Feeds that no longer fit the app: market\.json, funds\.json$/);
});

test('checkFeeds names a history archive answering HTTP 404 as a download problem, with no size note', async () => {
  const fetch = fakeFetch({ ...liveFeeds(), [historyUrl('XAUTRY')]: 404 });
  const reports = await checkFeeds({ fetch, ...fixtureLimits });
  const report = reports.find((candidate) => candidate.feed === historyFeed('XAUTRY')) as FeedReport;
  assert.deepEqual(report, {
    feed: 'history/XAUTRY.json',
    problems: ['download failed (HTTP 404): The history archive server answered HTTP 404'],
    notes: [`from ${historyUrl('XAUTRY')}`],
  });
  assert.match(formatReports(reports), /Feeds that no longer fit the app: history\/XAUTRY\.json$/);
});

test('checkFeeds names a timeout as a download error', async () => {
  const never: FetchLike = () => new Promise(() => {});
  const reports = await checkFeeds({ fetch: never, timeoutMs: 5, now: () => NOW });
  assert.deepEqual(reports.map((report) => report.problems[0]), [
    'download failed (timeout): The market data did not arrive within 0 s',
    'download failed (timeout): The fund data did not arrive within 0 s',
    'download failed (timeout): The history archive did not arrive within 0 s',
    'download failed (timeout): The history archive did not arrive within 0 s',
    'download failed (timeout): The history archive did not arrive within 0 s',
  ]);
});

test('checkFeeds reports a body that is not JSON, or a rejected file, as a format problem', async () => {
  const raw = marketFixture();
  raw.schema_version = 5;
  const fetch = fakeFetch({ ...liveHistories(), [MARKET_URL]: raw, [FUNDS_URL]: '<html>not json</html>', [historyUrl('EURTRY')]: '<html>' });
  const reports = await checkFeeds({ fetch, ...fixtureLimits });
  assertProblem(reports[0] as FeedReport, /^the app's reader rejects it: schema_version 5/);
  assertProblem(reports[1] as FeedReport, /^the app's reader rejects it: Invalid fund data at \$: the response is not valid JSON/);
  assert.deepEqual(reports[3]?.problems, ["the app's reader rejects it: Invalid history archive at $: the response is not valid JSON"]);
});

test('checkFeeds uses overridden URLs, the history base included (with or without its trailing slash)', async () => {
  for (const historyBaseUrl of ['https://example.test/history/', 'https://example.test/history']) {
    const fetch = fakeFetch({
      'https://example.test/m.json': marketFixture(),
      'https://example.test/f.json': fundsFixture(),
      ...Object.fromEntries(REQUIRED_MARKETS.map((key) => [`https://example.test/history/${key}.json`, historyFixture(key)])),
    });
    const reports = await checkFeeds({
      fetch,
      marketUrl: 'https://example.test/m.json',
      fundsUrl: 'https://example.test/f.json',
      historyBaseUrl,
      ...fixtureLimits,
    });
    assert.deepEqual(reports.flatMap((report) => report.problems), []);
    assert.equal(fetch.urls.length, 5);
  }
});

test('checkFeeds names the download failure for each market when the history base points at a missing path', async () => {
  const missing = 'https://example.test/history/nope/';
  const fetch = fakeFetch({ ...liveFeeds(), ...Object.fromEntries(REQUIRED_MARKETS.map((key) => [`${missing}${key}.json`, 404])) });
  const reports = await checkFeeds({ fetch, historyBaseUrl: missing, ...fixtureLimits });
  assert.deepEqual(reports.map((report) => [report.feed, report.problems]), [
    [MARKET_FEED, []],
    [FUNDS_FEED, []],
    ...REQUIRED_MARKETS.map((key) => [historyFeed(key), ['download failed (HTTP 404): The history archive server answered HTTP 404']]),
  ]);
  assert.match(formatReports(reports), /Feeds that no longer fit the app: history\/USDTRY\.json, history\/EURTRY\.json, history\/XAUTRY\.json$/);
});
