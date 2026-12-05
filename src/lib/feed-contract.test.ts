import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import type { FetchLike } from '../data/http.ts';
import { FUNDS_URL } from '../data/funds/fetch.ts';
import { MARKET_URL } from '../data/market/fetch.ts';
import {
  checkFeeds,
  checkFundsFeed,
  checkMarketFeed,
  COVERAGE_FLOORS,
  formatReports,
  FUNDS_FEED,
  MARKET_FEED,
  MIN_FUNDS,
  type FeedReport,
} from './feed-contract.ts';

const NOW = new Date('2026-12-04T12:00:00Z');
/** The trimmed fixture has 12 funds, so the fund minimum is lowered for it. */
const FIXTURE_MIN = 12;

function marketFixture(): any {
  return JSON.parse(readFileSync(new URL('../data/market/fixtures/market.v4.json', import.meta.url), 'utf8'));
}

function fundsFixture(): any {
  return JSON.parse(readFileSync(new URL('../data/funds/fixtures/funds.trimmed.json', import.meta.url), 'utf8'));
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

test('checkFeeds downloads both live URLs and passes on good data', async () => {
  const fetch = fakeFetch({ [MARKET_URL]: marketFixture(), [FUNDS_URL]: fundsFixture() });
  const reports = await checkFeeds({ fetch, minFunds: FIXTURE_MIN, now: () => NOW });
  assert.deepEqual(fetch.urls.sort(), [FUNDS_URL, MARKET_URL].sort());
  assert.deepEqual(reports.map((report) => [report.feed, report.problems]), [
    [MARKET_FEED, []],
    [FUNDS_FEED, []],
  ]);
  assert.equal(reports[0]?.notes[0], `from ${MARKET_URL}`);
  assert.match(formatReports(reports), /market\.json: OK[\s\S]*funds\.json: OK[\s\S]*Every feed fits the app\.$/);
});

test('checkFeeds names the feed and the download error: HTTP status and network', async () => {
  const fetch = fakeFetch({ [MARKET_URL]: 404, [FUNDS_URL]: new TypeError('fetch failed') });
  const reports = await checkFeeds({ fetch, now: () => NOW });
  assert.deepEqual(reports.map((report) => [report.feed, report.problems]), [
    [MARKET_FEED, ['download failed (HTTP 404): The market data server answered HTTP 404']],
    [FUNDS_FEED, ['download failed (network error): Could not reach the fund data: fetch failed']],
  ]);
  const text = formatReports(reports);
  assert.match(text, /market\.json: FAILED \(1 problem\)\n  ✗ download failed \(HTTP 404\)/);
  assert.match(text, /Feeds that no longer fit the app: market\.json, funds\.json$/);
});

test('checkFeeds names a timeout as a download error', async () => {
  const never: FetchLike = () => new Promise(() => {});
  const reports = await checkFeeds({ fetch: never, timeoutMs: 5, now: () => NOW });
  assert.deepEqual(
    reports.map((report) => report.problems[0]),
    ['download failed (timeout): The market data did not arrive within 0 s', 'download failed (timeout): The fund data did not arrive within 0 s'],
  );
});

test('checkFeeds reports a body that is not JSON, or a rejected file, as a format problem', async () => {
  const raw = marketFixture();
  raw.schema_version = 5;
  const fetch = fakeFetch({ [MARKET_URL]: raw, [FUNDS_URL]: '<html>not json</html>' });
  const reports = await checkFeeds({ fetch, now: () => NOW });
  assertProblem(reports[0] as FeedReport, /^the app's reader rejects it: schema_version 5/);
  assertProblem(reports[1] as FeedReport, /^the app's reader rejects it: Invalid fund data at \$: the response is not valid JSON/);
});

test('checkFeeds uses overridden URLs', async () => {
  const fetch = fakeFetch({ 'https://example.test/m.json': marketFixture(), 'https://example.test/f.json': fundsFixture() });
  const reports = await checkFeeds({
    fetch,
    marketUrl: 'https://example.test/m.json',
    fundsUrl: 'https://example.test/f.json',
    minFunds: FIXTURE_MIN,
    now: () => NOW,
  });
  assert.deepEqual(reports.flatMap((report) => report.problems), []);
});
