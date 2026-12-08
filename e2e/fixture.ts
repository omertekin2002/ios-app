/**
 * The shared setup for every e2e spec: the app runs against the committed fixture, never the live
 * feed, with the browser clock fixed, and a test fails on any page error or console error.
 *
 * - `MARKET_URL` is answered with `src/data/market/fixtures/market.v4.json`, `FUNDS_URL` with
 *   `src/data/funds/fixtures/funds.trimmed.json`, the USD/TRY history archive with
 *   `src/data/market/fixtures/history.USDTRY.trimmed.json` and every other market's archive with an
 *   empty one (all aborted once a test calls `feed.goOffline()`; `feed.serveHistory()` changes the
 *   archive's answer); every other request that leaves the local web server is blocked.
 * - `Date` is fixed with `page.clock` at `now` (by default 10 minutes after the fixture's
 *   `generated_at`, so the data is fresh); override it with `test.use({ now })`.
 * - `allowedConsoleErrors` lists the console errors a test expects, e.g. the browser's own
 *   "Failed to load resource" line for a request the test aborts on purpose.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';

import { test as base, expect } from '@playwright/test';

import { FUNDS_URL } from '../src/data/funds/fetch.ts';
import { parseFundsSnapshot } from '../src/data/funds/schema.ts';
import { MARKET_URL } from '../src/data/market/fetch.ts';
import { HISTORY_BASE_URL } from '../src/data/market/history-load.ts';
import { parseMarketSnapshot, type Market } from '../src/data/market/schema.ts';

export { expect };

const FIXTURE_BODY = readFileSync(
  path.join(__dirname, '..', 'src', 'data', 'market', 'fixtures', 'market.v4.json'),
  'utf8',
);

/** The fixture as the app reads it, for expected values. */
export const fixture = parseMarketSnapshot(JSON.parse(FIXTURE_BODY));

const FUNDS_BODY = readFileSync(
  path.join(__dirname, '..', 'src', 'data', 'funds', 'fixtures', 'funds.trimmed.json'),
  'utf8',
);

/** The funds fixture as the app reads it, for expected values. */
export const fundsFixture = parseFundsSnapshot(JSON.parse(FUNDS_BODY));

/** The trimmed real USD/TRY history archive the app is served. */
export const HISTORY_BODY = readFileSync(
  path.join(__dirname, '..', 'src', 'data', 'market', 'fixtures', 'history.USDTRY.trimmed.json'),
  'utf8',
);

/** How the history archive is answered: the fixtures, an HTTP error status, or this body for every market. */
export type HistoryAnswer = 'fixture' | { status: number } | { body: string };

function historyBodyFor(url: string): string {
  const market = decodeURIComponent(url.slice(HISTORY_BASE_URL.length).replace(/\.json$/, ''));
  return market === 'USDTRY' ? HISTORY_BODY : JSON.stringify({ schema_version: 1, market, days: [] });
}

export const MINUTE_MS = 60 * 1000;

/** The fixture's `generated_at`, in ms since the epoch. */
export const GENERATED_AT_MS = Date.parse(fixture.generatedAt);

/** One market from the fixture, e.g. `marketOf('EURTRY')`. */
export function marketOf(key: string): Market {
  const market = fixture.markets[key];
  if (market === undefined) throw new Error(`The fixture has no market ${key}`);
  return market;
}

export type Feed = {
  /** From now on, requests for `MARKET_URL` and `FUNDS_URL` are aborted, as if the device were offline. */
  goOffline(): void;
  /** How many times the app requested `MARKET_URL`. */
  readonly requests: number;
  /** How many times the app requested `FUNDS_URL`. */
  readonly fundsRequests: number;
  /** Every history archive URL the app requested, in order. */
  readonly historyRequests: readonly string[];
  /** From now on, answers the history archive this way (the fixtures by default). */
  serveHistory(answer: HistoryAnswer): void;
};

type Options = {
  /** The time the page's clock is fixed at, in ms since the epoch. */
  now: number;
  /** Console errors this test expects; any other console error fails it. */
  allowedConsoleErrors: RegExp[];
  /** Start with `MARKET_URL` and `FUNDS_URL` aborted (no network from the first launch). */
  startOffline: boolean;
};

export const test = base.extend<Options & { feed: Feed; guard: void }>({
  now: [GENERATED_AT_MS + 10 * MINUTE_MS, { option: true }],
  allowedConsoleErrors: [[], { option: true }],
  startOffline: [false, { option: true }],

  feed: async ({ page, baseURL, startOffline }, use) => {
    const origin = new URL(baseURL ?? 'http://127.0.0.1').origin;
    let offline = startOffline;
    let requests = 0;
    let fundsRequests = 0;
    const historyRequests: string[] = [];
    let history: HistoryAnswer = 'fixture';
    await page.route('**/*', async (route) => {
      const url = route.request().url();
      if (url.startsWith(HISTORY_BASE_URL)) {
        historyRequests.push(url);
        if (offline) return route.abort('internetdisconnected');
        if (history !== 'fixture' && 'status' in history) return route.fulfill({ status: history.status, body: '' });
        const body = history === 'fixture' ? historyBodyFor(url) : history.body;
        return route.fulfill({ status: 200, contentType: 'application/json', body });
      }
      if (url === MARKET_URL || url === FUNDS_URL) {
        if (url === MARKET_URL) requests += 1;
        else fundsRequests += 1;
        if (offline) return route.abort('internetdisconnected');
        const body = url === MARKET_URL ? FIXTURE_BODY : FUNDS_BODY;
        return route.fulfill({ status: 200, contentType: 'application/json', body });
      }
      if (new URL(url).origin === origin) return route.continue();
      return route.abort('blockedbyclient');
    });
    await use({
      goOffline() {
        offline = true;
      },
      get requests() {
        return requests;
      },
      get fundsRequests() {
        return fundsRequests;
      },
      get historyRequests() {
        return historyRequests;
      },
      serveHistory(answer) {
        history = answer;
      },
    });
  },

  // Runs for every test: fixes the clock, routes the feed, and fails the test on any error.
  guard: [
    async ({ page, now, allowedConsoleErrors, feed }, use) => {
      void feed;
      await page.clock.setFixedTime(new Date(now));
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
      page.on('console', (message) => {
        if (message.type() !== 'error') return;
        const text = message.text();
        if (allowedConsoleErrors.some((pattern) => pattern.test(text))) return;
        errors.push(`console.error: ${text}`);
      });
      await use();
      expect(errors, 'the page logged errors').toEqual([]);
    },
    { auto: true },
  ],
});
