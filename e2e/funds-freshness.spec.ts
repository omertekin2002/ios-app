import { readFileSync } from 'node:fs';
import path from 'node:path';

import type { Page } from '@playwright/test';

import { FUNDS_URL } from '../src/data/funds/fetch.ts';
import { OFFLINE_NOTICE } from '../src/lib/load-state.ts';
import { expect, fundsFixture, MINUTE_MS, test } from './fixture.ts';

// The funds fixture was fetched on Thursday 2026-12-03 at 10:15:32 Istanbul time (07:15:32Z).
const FETCHED_AT_MS = Date.parse(fundsFixture.fetchedAt);

const RAW_FUNDS = JSON.parse(
  readFileSync(path.join(__dirname, '..', 'src', 'data', 'funds', 'fixtures', 'funds.trimmed.json'), 'utf8'),
) as Record<string, unknown>;

/** The banner on the current screen says `label` and `age`, with no notice. */
async function expectBanner(page: Page, label: string, age: string, sentence: string) {
  await expect(page.getByTestId('freshness-label')).toHaveText(label);
  await expect(page.getByTestId('freshness-age')).toHaveText(age);
  await expect(page.getByTestId('freshness-banner')).toHaveAttribute('aria-label', `${sentence} ${age}.`);
  await expect(page.getByTestId('freshness-notice')).toHaveCount(0);
}

/** Hides then shows the page, which React Native Web's AppState reports as background, then active. */
async function backgroundAndReturn(page: Page) {
  for (const state of ['hidden', 'visible']) {
    await page.evaluate((visibility) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
      document.dispatchEvent(new Event('visibilitychange'));
    }, state);
  }
}

test.describe('10 minutes after the file was fetched', () => {
  test.use({ now: FETCHED_AT_MS + 10 * MINUTE_MS });

  test('the Funds tab and the fund detail screen say the fund data is up to date', async ({ page }) => {
    await page.goto('/funds');
    await expect(page.getByTestId('fund-row')).toHaveCount(fundsFixture.funds.length);
    await expectBanner(page, 'Up to date', 'Updated 10 min ago', 'Fund data is up to date.');
    // At the top of the tab, above the search field.
    const banner = await page.getByTestId('freshness-banner').boundingBox();
    const search = await page.getByTestId('funds-search').boundingBox();
    if (banner === null || search === null) throw new Error('expected the banner and the search field on screen');
    expect(banner.y + banner.height).toBeLessThanOrEqual(search.y);

    await page.getByTestId('fund-row').filter({ hasText: 'AAL' }).click();
    await expect(page).toHaveURL(/\/fund\/AAL$/);
    await expectBanner(page, 'Up to date', 'Updated 10 min ago', 'Fund data is up to date.');
  });
});

test.describe('two weekdays later at 14:00 Istanbul time', () => {
  // Monday 2026-12-07: Friday's and Monday's files should both be out.
  test.use({ now: Date.parse('2026-12-07T14:00:00+03:00') });

  test('the Funds tab and the fund detail screen say the fund data is delayed', async ({ page }) => {
    await page.goto('/funds');
    await expectBanner(page, 'Delayed', 'Updated 4 d ago', 'Fund data is delayed.');

    await page.goto('/fund/AAL');
    await expect(page.getByTestId('fund-detail-name')).toBeVisible();
    await expectBanner(page, 'Delayed', 'Updated 4 d ago', 'Fund data is delayed.');
  });
});

test.describe('offline with a saved copy', () => {
  // Chromium logs every aborted request as a console error; that one is expected here.
  test.use({ allowedConsoleErrors: [/^Failed to load resource: net::ERR_INTERNET_DISCONNECTED$/] });

  test('the banner carries the offline notice on both screens', async ({ page, feed }) => {
    await page.goto('/funds');
    await expect(page.getByTestId('fund-row')).toHaveCount(fundsFixture.funds.length);
    await expect(page.getByTestId('freshness-notice')).toHaveCount(0);

    feed.goOffline();
    await page.reload();
    await expect(page.getByTestId('freshness-notice')).toHaveText(OFFLINE_NOTICE);
    await expect(page.getByTestId('freshness-banner')).toHaveAttribute(
      'aria-label',
      /^Fund data is up to date\. Updated .+\. Offline, showing saved data\.$/,
    );

    await page.goto('/fund/AAL');
    await expect(page.getByTestId('fund-detail-name')).toBeVisible();
    await expect(page.getByTestId('freshness-notice')).toHaveText(OFFLINE_NOTICE);
  });
});

test.describe('on return to the foreground', () => {
  // Thursday 14:00 Istanbul time: Thursday's file is the expected one.
  test.use({ now: Date.parse('2026-12-03T14:00:00+03:00') });

  test('the Funds tab refreshes and picks up the newer file', async ({ page }) => {
    // The first download is Wednesday's file; later ones fall through to the fixture (Thursday's).
    // Registered after the shared fixture's route, so it answers FUNDS_URL first.
    const wednesday = { ...RAW_FUNDS, fetchedAt: '2026-12-02T07:15:32Z' };
    let served = 0;
    await page.route(FUNDS_URL, (route) => {
      served += 1;
      if (served > 1) return route.fallback();
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(wednesday) });
    });

    await page.goto('/funds');
    await expectBanner(page, 'Delayed', 'Updated 1 d ago', 'Fund data is delayed.');
    expect(served).toBe(1);

    await backgroundAndReturn(page);
    await expect.poll(() => served).toBe(2);
    await expectBanner(page, 'Up to date', 'Updated 3 h ago', 'Fund data is up to date.');
  });

  test('the board alone never downloads funds.json, even after returning to the foreground', async ({ page, feed }) => {
    await page.goto('/');
    await expect(page.getByTestId('spot-header')).toBeVisible();
    const marketRequests = feed.requests;

    await backgroundAndReturn(page);
    await expect.poll(() => feed.requests).toBeGreaterThan(marketRequests);
    expect(feed.fundsRequests).toBe(0);
  });
});
