/**
 * The data contract watch: does each live feed still fit the app's readers?
 *
 * Every unit test runs on committed fixtures, so CI stays green when futuresyield's `market.json` or
 * history archive (`data/history/markets/<MARKET>.json`), or fund-returns' `funds.json`, drifts.
 * This module runs a feed's parsed JSON through the app's own reader and a few checks on top of it,
 * and returns readable problems; no problems means the feed still fits the app.
 * `scripts/check-feeds.ts` downloads the files and prints the reports, and
 * `.github/workflows/feeds.yml` runs it every weekday.
 *
 * The history reader skips a day it can't read instead of failing, so a renamed field inside an
 * archived day would leave every contract's History chart empty without an error. The history check
 * therefore counts readable and skipped days and asks whether the latest day's contracts can still
 * draw a yield and a price chart. Each archive is downloaded whole and cached by the app, so its size
 * is checked against a ceiling too.
 *
 * `funds.json` has no schema version and its reader is lenient (a renamed key reads as missing), so
 * the funds check also compares coverage (the share of funds with each field) against floors set
 * well below the live file's values. Staleness is not a problem here: an old file still fits the
 * app, and freshness is the banners' job; the report only notes each file's age.
 *
 * Pure module: no React Native imports, and `fetch` is injected, so `node --test` can run it.
 */

import { HttpStatusError, NetworkError, TimeoutError, type FetchLike } from '../data/http.ts';
import { fetchFunds, FUNDS_URL } from '../data/funds/fetch.ts';
import { InvalidFundsDataError, parseFundsSnapshot, type Fund } from '../data/funds/schema.ts';
import { fetchMarket, MARKET_URL } from '../data/market/fetch.ts';
import { fetchMarketHistory, HISTORY_BASE_URL } from '../data/market/history-load.ts';
import {
  InvalidHistoryDataError,
  parseMarketHistory,
  UnsupportedHistorySchemaError,
  type MarketHistory,
} from '../data/market/history.ts';
import {
  InvalidMarketDataError,
  parseMarketSnapshot,
  readSpotPaceWindow,
  UnsupportedSchemaError,
  type MarketSnapshot,
} from '../data/market/schema.ts';
import { contractHistorySeries, contractPriceSeries, hasEnoughCloses } from './contract-history.ts';
import { hasEnoughPrices } from './price-chart.ts';

export const MARKET_FEED = 'market.json';
export const FUNDS_FEED = 'funds.json';

/** The report name for one market's history archive, e.g. `history/USDTRY.json`. */
export function historyFeed(marketKey: string): string {
  return `history/${marketKey}.json`;
}

/** The markets the board is built around; each must stay in the file. */
export const REQUIRED_MARKETS = ['USDTRY', 'EURTRY', 'XAUTRY'] as const;

/**
 * The markets whose spot pace (`spot_trend`) the spot screen's "Past pace" section shows: only USD/TRY
 * publishes one (EUR/TRY and XAU/TRY publish `null`). The app reads it leniently, so a changed shape
 * would hide the section without an error; the check fails instead.
 */
export const SPOT_TREND_MARKETS = ['USDTRY'] as const;

/** The live file had 1,078 funds on 2026-12-04. Funds open and close, so leave plenty of room. */
export const MIN_FUNDS = 800;

/**
 * The largest share of entries a reader may skip: `funds` entries without a string `code` or
 * `name`, or archived days the history reader can't read. Live: 0 for both.
 */
export const MAX_SKIPPED_SHARE = 0.02;

/**
 * The fewest readable days each history archive must have. Live on 2026-12-06: 27 closes from
 * 2026-10-26 to 2026-12-04. The archive only grows, so a reset or a broken file falls below this.
 */
export const MIN_HISTORY_DAYS = 20;

/**
 * The largest history archive body, as served, before the report fails: about the size of
 * `funds.json`, the largest file the app already downloads. On 2026-12-06 USDTRY.json was 331,249
 * bytes and grew about 12 KB a session; the app downloads and caches a market's whole file when a
 * contract opens.
 */
export const MAX_HISTORY_BYTES = 2_000_000;

/**
 * The smallest share of read funds that must have each field. Measured on the live file on
 * 2026-12-04 (1,078 funds): 1-month return 1,063 (98.6%), 1-year return 981 (91.0%), risk class 963
 * (89.3%), umbrella, size and a chartable price history (2+ published prices over the 129
 * `priceDates`) 1,078 (100%), latest price 1,046 (97.0%). The floors sit well below those, so
 * day-to-day churn passes but a renamed or removed field (which drops its share to 0) fails.
 */
export const COVERAGE_FLOORS = {
  '1-month return': 0.8,
  '1-year return': 0.7,
  'risk class': 0.7,
  umbrella: 0.9,
  size: 0.9,
  'latest price': 0.8,
  'price chart (2+ published prices)': 0.9,
} as const;

export type CoverageField = keyof typeof COVERAGE_FLOORS;

const COVERAGE_TESTS: Record<CoverageField, (fund: Fund) => boolean> = {
  '1-month return': (fund) => fund.returns['1m'] !== null,
  '1-year return': (fund) => fund.returns['1y'] !== null,
  'risk class': (fund) => fund.risk !== null,
  umbrella: (fund) => fund.umbrella !== null,
  size: (fund) => fund.size !== null,
  'latest price': (fund) => fund.latestPrice !== null,
  // The fund detail screen draws a chart only with two or more non-null prices.
  'price chart (2+ published prices)': (fund) => hasEnoughPrices(fund.priceHistory),
};

export type FeedReport = {
  /** `market.json`, `funds.json` or `history/<MARKET>.json`. */
  feed: string;
  /** What no longer fits the app; empty when the feed passes. */
  problems: string[];
  /** Context for a reader of the report (counts, coverage, age); never a failure. */
  notes: string[];
};

function percent(share: number): string {
  return `${(share * 100).toFixed(1)}%`;
}

/** How old a timestamp is, e.g. `2.5 h ago`; `null` when it can't be read. */
function age(timestamp: string, now: Date): string | null {
  const ms = now.getTime() - Date.parse(timestamp);
  if (Number.isNaN(ms)) return null;
  const hours = ms / 3_600_000;
  return hours < 48 ? `${hours.toFixed(1)} h ago` : `${(hours / 24).toFixed(1)} days ago`;
}

/** A reader error as a problem, or `null` when `error` is not one of the readers' errors. */
function readerProblem(error: unknown): string | null {
  if (error instanceof UnsupportedSchemaError || error instanceof UnsupportedHistorySchemaError) {
    return `the app's reader rejects it: schema_version ${JSON.stringify(error.version)} is not the supported one (${error.message})`;
  }
  if (
    error instanceof InvalidMarketDataError ||
    error instanceof InvalidFundsDataError ||
    error instanceof InvalidHistoryDataError
  ) {
    return `the app's reader rejects it: ${error.message}`;
  }
  return null;
}

function marketChecks(snapshot: MarketSnapshot): string[] {
  const problems: string[] = [];
  const keys = Object.keys(snapshot.markets);
  // The reader already checks that each `market_order` key and `default_market` is in `markets`;
  // these repeat it so the contract is written down in one place.
  for (const key of snapshot.marketOrder) {
    if (!keys.includes(key)) problems.push(`market_order lists ${key}, which is not in markets`);
  }
  if (!keys.includes(snapshot.defaultMarket)) {
    problems.push(`default_market ${snapshot.defaultMarket} is not in markets`);
  }
  for (const key of REQUIRED_MARKETS) {
    const market = snapshot.markets[key];
    if (market === undefined) {
      problems.push(`market ${key} is missing from markets`);
      continue;
    }
    if (!snapshot.marketOrder.includes(key)) problems.push(`market ${key} is missing from market_order`);
    if (market.contracts.length === 0) {
      problems.push(`market ${key} has no contracts`);
    } else if (!market.contracts.some((contract) => contract.annualizedYieldPercent !== null)) {
      problems.push(`market ${key} has no contract with a published annual yield (annualized_yield_percent)`);
    }
  }
  return problems;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * A window futuresyield lists but couldn't measure: `{ "lookback_days": 365, "daily_factor": null }`
 * (`fetch_spot_trend` in its `scripts/update_data.py`). The app skips it, as it should.
 */
function isUnmeasuredWindow(window: unknown): boolean {
  return isObject(window) && window.daily_factor === null;
}

/**
 * The spot pace the lenient reader drops: a market in {@link SPOT_TREND_MARKETS} that publishes none,
 * any market's published (non-null) `spot_trend` the reader reads as `null`, and published windows
 * it skips (other than ones futuresyield marks unmeasured).
 */
function spotTrendChecks(json: unknown, snapshot: MarketSnapshot): string[] {
  const problems: string[] = [];
  const rawMarkets = isObject(json) && isObject(json.markets) ? json.markets : {};
  for (const [key, market] of Object.entries(snapshot.markets)) {
    const raw = rawMarkets[key];
    const published = isObject(raw) ? raw.spot_trend : undefined;
    const required = (SPOT_TREND_MARKETS as readonly string[]).includes(key);
    if (published === undefined || published === null) {
      if (required) problems.push(`market ${key} publishes no spot_trend, so its Past pace section is hidden`);
      continue;
    }
    if (market.spotTrend === null) {
      problems.push(
        `market ${key} publishes a spot_trend the app can't read (a headline field, selection, source or windows ` +
          'has another shape), so its Past pace section is hidden',
      );
      continue;
    }
    // Each window on its own, so a kept placeholder can't hide a measured window the reader skips.
    const listed = isObject(published) && Array.isArray(published.windows) ? published.windows : [];
    listed.forEach((window, index) => {
      if (isUnmeasuredWindow(window) || readSpotPaceWindow(window) !== null) return;
      const lookback = isObject(window) ? window.lookback_days : undefined;
      problems.push(
        `market ${key}: the app can't read measured spot_trend window ${index}` +
          (typeof lookback === 'number' ? ` (${lookback}-day lookback)` : ''),
      );
    });
  }
  return problems;
}

/** Checks a parsed `market.json` against the app's reader and the board's needs. */
export function checkMarketFeed(json: unknown, now: Date = new Date()): FeedReport {
  const report: FeedReport = { feed: MARKET_FEED, problems: [], notes: [] };
  let snapshot: MarketSnapshot;
  try {
    snapshot = parseMarketSnapshot(json);
  } catch (error) {
    const problem = readerProblem(error);
    if (problem === null) throw error;
    report.problems.push(problem);
    return report;
  }
  report.problems.push(...marketChecks(snapshot), ...spotTrendChecks(json, snapshot));
  report.notes.push(
    `schema_version ${snapshot.schemaVersion}, generated_at ${snapshot.generatedAt}` +
      (age(snapshot.generatedAt, now) === null ? '' : ` (${age(snapshot.generatedAt, now)})`),
  );
  for (const key of snapshot.marketOrder) {
    const contracts = snapshot.markets[key]?.contracts ?? [];
    const withYield = contracts.filter((contract) => contract.annualizedYieldPercent !== null).length;
    report.notes.push(`${key}: ${contracts.length} contracts, ${withYield} with an annual yield`);
    const trend = snapshot.markets[key]?.spotTrend ?? null;
    if (trend !== null) {
      report.notes.push(
        `${key}: spot pace ${trend.annualizedPercent}% / yr over a ${trend.lookbackDays}-day lookback ` +
          `(${trend.selection ?? 'no selection'}), ${trend.windows.length} windows`,
      );
    }
  }
  return report;
}

export type FundsCheckOptions = {
  /** The fewest funds the file may list; the 12-fund test fixture passes a lower one. */
  minFunds?: number;
  now?: Date;
};

/** Checks a parsed `funds.json` against the app's reader, the fund count and field coverage. */
export function checkFundsFeed(json: unknown, { minFunds = MIN_FUNDS, now = new Date() }: FundsCheckOptions = {}): FeedReport {
  const report: FeedReport = { feed: FUNDS_FEED, problems: [], notes: [] };
  let snapshot: ReturnType<typeof parseFundsSnapshot>;
  try {
    snapshot = parseFundsSnapshot(json);
  } catch (error) {
    const problem = readerProblem(error);
    if (problem === null) throw error;
    report.problems.push(problem);
    return report;
  }

  const { funds, skipped } = snapshot;
  const entries = funds.length + skipped;
  const fetchedAge = age(snapshot.fetchedAt, now);
  report.notes.push(`fetchedAt ${snapshot.fetchedAt}${fetchedAge === null ? '' : ` (${fetchedAge})`}`);
  report.notes.push(`${funds.length} funds read, ${skipped} of ${entries} entries skipped`);

  if (funds.length < minFunds) {
    report.problems.push(`only ${funds.length} funds read; expected at least ${minFunds}`);
  }
  if (entries > 0 && skipped / entries > MAX_SKIPPED_SHARE) {
    report.problems.push(
      `${skipped} of ${entries} entries (${percent(skipped / entries)}) were skipped for having no string code or name; ` +
        `at most ${percent(MAX_SKIPPED_SHARE)} may be`,
    );
  }
  if (funds.length === 0) return report;

  for (const field of Object.keys(COVERAGE_FLOORS) as CoverageField[]) {
    const count = funds.filter(COVERAGE_TESTS[field]).length;
    const share = count / funds.length;
    const floor = COVERAGE_FLOORS[field];
    report.notes.push(`${field}: ${count} of ${funds.length} (${percent(share)}, floor ${percent(floor)})`);
    if (share < floor) {
      report.problems.push(
        `only ${count} of ${funds.length} funds (${percent(share)}) have a ${field}; expected at least ${percent(floor)} ` +
          '(a renamed or removed field reads as missing)',
      );
    }
  }
  return report;
}

export type HistoryCheckOptions = {
  /** The fewest readable days the archive may have; the 8-day test fixture passes a lower one. */
  minDays?: number;
  now?: Date;
};

function historyChecks(history: MarketHistory, minDays: number): string[] {
  const problems: string[] = [];
  const { days, skipped } = history;
  const entries = days.length + skipped;
  if (days.length < minDays) {
    problems.push(`only ${days.length} archived days read; expected at least ${minDays}`);
  }
  if (entries > 0 && skipped / entries > MAX_SKIPPED_SHARE) {
    problems.push(
      `${skipped} of ${entries} archived days (${percent(skipped / entries)}) were skipped because the app's reader ` +
        `can't read them; at most ${percent(MAX_SKIPPED_SHARE)} may be`,
    );
  }
  const latest = days.at(-1);
  if (latest === undefined) return problems;

  const contracts = latest.market.contracts;
  if (!contracts.some((contract) => contract.annualizedYieldPercent !== null)) {
    problems.push(`the latest day (${latest.date}) has no contract with a published annual yield (annualized_yield_percent)`);
  }
  if (!contracts.some((contract) => contract.last !== null)) {
    problems.push(`the latest day (${latest.date}) has no contract with a published last price (last)`);
  }
  // "Chartable" means what the History chart means: two or more published values for the symbol.
  if (!contracts.some((contract) => hasEnoughCloses(contractHistorySeries(history, contract.symbol)))) {
    problems.push(
      `no contract listed on the latest day (${latest.date}) has two or more published annual yields, so no Yield history chart can draw`,
    );
  }
  if (!contracts.some((contract) => hasEnoughCloses(contractPriceSeries(history, contract.symbol)))) {
    problems.push(
      `no contract listed on the latest day (${latest.date}) has two or more published last prices, so no Price history chart can draw`,
    );
  }
  return problems;
}

/**
 * Checks a parsed history archive for `marketKey` against the app's reader and the History chart's
 * needs. The body's size is checked by {@link checkFeeds}, which sees it as served.
 */
export function checkHistoryFeed(
  json: unknown,
  marketKey: string,
  { minDays = MIN_HISTORY_DAYS, now = new Date() }: HistoryCheckOptions = {},
): FeedReport {
  const report: FeedReport = { feed: historyFeed(marketKey), problems: [], notes: [] };
  let history: MarketHistory;
  try {
    history = parseMarketHistory(json, marketKey);
  } catch (error) {
    const problem = readerProblem(error);
    if (problem === null) throw error;
    report.problems.push(problem);
    return report;
  }
  report.problems.push(...historyChecks(history, minDays));

  const { days, skipped } = history;
  report.notes.push(`${days.length} archived days read, ${skipped} of ${days.length + skipped} skipped`);
  const first = days[0];
  const latest = days.at(-1);
  if (first !== undefined && latest !== undefined) {
    const latestAge = age(latest.generatedAt, now);
    report.notes.push(
      `sessions ${first.date} to ${latest.date} (latest generated_at ${latest.generatedAt}` +
        `${latestAge === null ? '' : `, ${latestAge}`})`,
    );
    const late = days.filter((day) => day.date !== day.marketDate).length;
    report.notes.push(`${late} of ${days.length} closes have a date other than their market_date (left out of yield charts)`);
    report.notes.push(`${latest.market.contracts.length} contracts on the latest day`);
  }
  return report;
}

/** How many bytes `text` takes as UTF-8, the way it was served. */
function utf8Length(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** Wraps `fetch` so the length of the body it reads can be measured as served, not re-serialized. */
function measuringFetch(fetch: FetchLike): { fetch: FetchLike; bytes: () => number | null } {
  let bytes: number | null = null;
  const wrapped: FetchLike = async (url, init) => {
    const response = await fetch(url, init);
    return {
      ok: response.ok,
      status: response.status,
      text: async () => {
        const text = await response.text();
        bytes = utf8Length(text);
        return text;
      },
    };
  };
  return { fetch: wrapped, bytes: () => bytes };
}

/** One market's archive URL under `baseUrl`, as `historyUrl` builds it under the app's base. */
export function historyUrlUnder(baseUrl: string, marketKey: string): string {
  return `${baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`}${encodeURIComponent(marketKey)}.json`;
}

/** A download failure as a problem, or `null` when `error` is not a transport error. */
function downloadProblem(error: unknown): string | null {
  if (error instanceof HttpStatusError) return `download failed (HTTP ${error.status}): ${error.message}`;
  if (error instanceof TimeoutError) return `download failed (timeout): ${error.message}`;
  if (error instanceof NetworkError) return `download failed (network error): ${error.message}`;
  return null;
}

export type CheckFeedsOptions = {
  fetch: FetchLike;
  marketUrl?: string;
  fundsUrl?: string;
  /** The history archive's base URL; each market's file is `<base><MARKET>.json`. */
  historyBaseUrl?: string;
  timeoutMs?: number;
  minFunds?: number;
  minHistoryDays?: number;
  maxHistoryBytes?: number;
  now?: () => Date;
};

/** The script's timeout: longer than the app's 10 s, since a slow runner isn't a contract change. */
export const CHECK_TIMEOUT_MS = 60_000;

/**
 * Downloads every feed with the app's own fetches and checks each: `market.json`, `funds.json` and
 * the history archive of each market in {@link REQUIRED_MARKETS}. A download error (network,
 * timeout, HTTP status) is reported as such, so it can't be mistaken for a format change.
 */
export async function checkFeeds({
  fetch,
  marketUrl = MARKET_URL,
  fundsUrl = FUNDS_URL,
  historyBaseUrl = HISTORY_BASE_URL,
  timeoutMs = CHECK_TIMEOUT_MS,
  minFunds = MIN_FUNDS,
  minHistoryDays = MIN_HISTORY_DAYS,
  maxHistoryBytes = MAX_HISTORY_BYTES,
  now = () => new Date(),
}: CheckFeedsOptions): Promise<FeedReport[]> {
  const run = async (
    feed: string,
    url: string,
    download: () => Promise<{ raw: unknown }>,
    check: (raw: unknown) => FeedReport,
  ): Promise<FeedReport> => {
    try {
      const { raw } = await download();
      const report = check(raw);
      report.notes.unshift(`from ${url}`);
      return report;
    } catch (error) {
      const problem = downloadProblem(error) ?? readerProblem(error);
      if (problem === null) throw error;
      return { feed, problems: [problem], notes: [`from ${url}`] };
    }
  };

  const runHistory = async (marketKey: string): Promise<FeedReport> => {
    const url = historyUrlUnder(historyBaseUrl, marketKey);
    const measured = measuringFetch(fetch);
    const report = await run(
      historyFeed(marketKey),
      url,
      () => fetchMarketHistory({ fetch: measured.fetch, marketKey, url, timeoutMs }),
      (raw) => checkHistoryFeed(raw, marketKey, { minDays: minHistoryDays, now: now() }),
    );
    // Measured whenever the body arrived, even when the reader then rejected it.
    const bytes = measured.bytes();
    if (bytes !== null) {
      report.notes.splice(1, 0, `size ${bytes} bytes (ceiling ${maxHistoryBytes})`);
      if (bytes > maxHistoryBytes) {
        report.problems.push(
          `the file is ${bytes} bytes, more than the ${maxHistoryBytes}-byte ceiling; ` +
            'the app downloads and caches the whole archive when a contract opens',
        );
      }
    }
    return report;
  };

  return Promise.all([
    run(MARKET_FEED, marketUrl, () => fetchMarket({ fetch, url: marketUrl, timeoutMs }), (raw) => checkMarketFeed(raw, now())),
    run(FUNDS_FEED, fundsUrl, () => fetchFunds({ fetch, url: fundsUrl, timeoutMs }), (raw) =>
      checkFundsFeed(raw, { minFunds, now: now() }),
    ),
    ...REQUIRED_MARKETS.map(runHistory),
  ]);
}

/** The reports as plain text, one block per feed, ending with an overall verdict. */
export function formatReports(reports: readonly FeedReport[]): string {
  const lines: string[] = [];
  for (const report of reports) {
    lines.push(`${report.feed}: ${report.problems.length === 0 ? 'OK' : `FAILED (${report.problems.length} problem${report.problems.length === 1 ? '' : 's'})`}`);
    for (const problem of report.problems) lines.push(`  ✗ ${problem}`);
    for (const note of report.notes) lines.push(`  · ${note}`);
  }
  const failed = reports.filter((report) => report.problems.length > 0).map((report) => report.feed);
  lines.push(failed.length === 0 ? 'Every feed fits the app.' : `Feeds that no longer fit the app: ${failed.join(', ')}`);
  return lines.join('\n');
}
