/**
 * The spot screen's "Past pace" section: futuresyield's published pace of the spot over past windows
 * (`spot_trend`), which only USD/TRY publishes. Values come from the fixture
 * (`src/data/market/fixtures/market.v4.json`); expected texts are written out where the spec checks
 * the format, and built with the screen's own helpers (in the same separators) where it checks that
 * every published window is shown.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import { MARKET_URL } from '../src/data/market/fetch.ts';
import { DEFAULT_SEPARATORS, setNumberSeparators, type NumberSeparators } from '../src/lib/separators.ts';
import {
  FASTEST_NOTE,
  SPOT_PACE_HEADING,
  SPOT_PACE_NOTE,
  spotPaceHeadlineLabel,
  spotPaceWindowLabel,
  spotPaceWindowRange,
  spotPaceWindowTitle,
} from '../src/lib/spot-pace.ts';
import { expect, marketOf, test } from './fixture.ts';

const usd = marketOf('USDTRY');
const trend = usd.spotTrend!;
const SOURCE = 'Source: Daily close via borsapy FX history vs. current spot.';

const FIXTURE_JSON = readFileSync(path.join(__dirname, '..', 'src', 'data', 'market', 'fixtures', 'market.v4.json'), 'utf8');

/** `compute()`'s result with `separators` set in this process only while computing it. */
function inSeparators<T>(separators: NumberSeparators, compute: () => T): T {
  setNumberSeparators(separators);
  try {
    return compute();
  } finally {
    setNumberSeparators(DEFAULT_SEPARATORS);
  }
}

/** Asserts that `first` is laid out above `second`. */
async function expectAbove(first: Locator, second: Locator) {
  const a = await first.boundingBox();
  const b = await second.boundingBox();
  expect(a).not.toBeNull();
  expect(b).not.toBeNull();
  expect(a!.y + a!.height).toBeLessThanOrEqual(b!.y + 0.5);
}

/** Answers `MARKET_URL` with `body` instead of the fixture (registered after the fixture's route, so it wins). */
async function serveMarket(page: Page, body: string) {
  await page.route(MARKET_URL, (route) => route.fulfill({ status: 200, contentType: 'application/json', body }));
}

/** The fixture's JSON with USD/TRY's `spot_trend` changed by `change`. */
function fixtureWithTrend(change: (trend: Record<string, unknown>) => unknown): string {
  const raw = JSON.parse(FIXTURE_JSON);
  raw.markets.USDTRY.spot_trend = change(raw.markets.USDTRY.spot_trend);
  return JSON.stringify(raw);
}

test.describe('in en-US', () => {
  test('USD/TRY shows its published past pace between History and Alert, labelled as not a forecast', async ({ page }) => {
    await page.goto('/spot/USDTRY');

    const heading = page.getByTestId('spot-heading-pace');
    await expect(heading).toHaveText(SPOT_PACE_HEADING);
    await expect(heading).toHaveAttribute('role', 'heading');
    await expect(page.getByRole('heading', { name: 'Past pace', exact: true })).toHaveCount(1);
    await expect(page.getByTestId('spot-pace-note')).toHaveText(
      "futuresyield's published pace of the spot over past windows. Not a forecast.",
    );
    expect(SPOT_PACE_NOTE).toContain('Not a forecast.');

    await expect(page.getByTestId('spot-pace-headline-text')).toHaveText('22.18% / yr over a 180-day lookback');
    await expect(page.getByTestId('spot-pace-selection')).toHaveText(FASTEST_NOTE);
    await expect(page.getByTestId('spot-pace-headline-range')).toHaveText('4 Jun 2026 46.0546 → 1 Dec 2026 50.8367');
    await expect(page.getByTestId('spot-pace-headline')).toHaveAttribute(
      'aria-label',
      '22.18% a year over a 180-day lookback, from 46.0546 on 4 Jun 2026 to 50.8367 on 1 Dec 2026. ' +
        'The fastest of the windows futuresyield measured.',
    );

    const windows = page.getByTestId('spot-pace-window');
    await expect(windows).toHaveCount(3);
    await expect(windows.getByTestId('spot-pace-window-title')).toHaveText([
      '365-day lookback · 19.75% / yr',
      '180-day lookback · 22.18% / yr',
      '30-day lookback · 19.66% / yr',
    ]);
    await expect(windows.getByTestId('spot-pace-window-range')).toHaveText([
      '1 Dec 2025 42.4519 → 1 Dec 2026 50.8367',
      '4 Jun 2026 46.0546 → 1 Dec 2026 50.8367',
      '1 Nov 2026 50.0921 → 1 Dec 2026 50.8367',
    ]);
    // Each window is one VoiceOver element with one label.
    for (const [index, window] of trend.windows.entries()) {
      await expect(windows.nth(index)).toHaveAttribute('aria-label', spotPaceWindowLabel(window, usd.priceDigits));
    }
    await expect(windows.first()).toHaveAttribute(
      'aria-label',
      '365-day lookback: 19.75% a year, from 42.4519 on 1 Dec 2025 to 50.8367 on 1 Dec 2026.',
    );
    await expect(page.getByTestId('spot-pace-source')).toHaveText(SOURCE);

    // Between the History chart and the Alert section.
    await expectAbove(page.getByTestId('spot-history'), heading);
    await expectAbove(page.getByTestId('spot-pace'), page.getByTestId('alert-heading'));

    // Only published values: no yield, carry or expected spot anywhere in the section.
    const text = (await page.getByTestId('spot-pace').innerText()).replace(/futuresyield/g, '');
    expect(text).not.toMatch(/yield|carry|expected|profit/i);
  });

  test('EUR/TRY and XAU/TRY publish no pace: no section and no empty heading', async ({ page }) => {
    for (const key of ['EURTRY', 'XAUTRY']) {
      expect(marketOf(key).spotTrend).toBeNull();
      await page.goto(`/spot/${key}`);
      await expect(page.getByTestId('spot-heading-history')).toHaveText('History');
      await expect(page.getByTestId('alert-heading')).toBeVisible();
      await expect(page.getByTestId('spot-pace')).toHaveCount(0);
      await expect(page.getByRole('heading', { name: SPOT_PACE_HEADING, exact: true })).toHaveCount(0);
    }
  });

  test('the board shows no pace', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('contract-row').first()).toBeVisible();
    await expect(page.getByTestId('spot-pace')).toHaveCount(0);
    await expect(page.getByText(/lookback/)).toHaveCount(0);
  });

  test('an older trend without windows or selection shows the headline and source only', async ({ page }) => {
    await serveMarket(
      page,
      fixtureWithTrend((published) => {
        const { windows: _windows, selection: _selection, ...rest } = published;
        return rest;
      }),
    );
    await page.goto('/spot/USDTRY');
    await expect(page.getByTestId('spot-pace-headline-text')).toHaveText('22.18% / yr over a 180-day lookback');
    await expect(page.getByTestId('spot-pace-headline')).toHaveAttribute(
      'aria-label',
      '22.18% a year over a 180-day lookback, from 46.0546 on 4 Jun 2026 to 50.8367 on 1 Dec 2026.',
    );
    await expect(page.getByTestId('spot-pace-selection')).toHaveCount(0);
    await expect(page.getByTestId('spot-pace-window')).toHaveCount(0);
    await expect(page.getByTestId('spot-pace-source')).toHaveText(SOURCE);
  });

  test('a broken spot_trend still loads the board and the spot screen, with no pace', async ({ page }) => {
    await serveMarket(page, fixtureWithTrend(() => ({ lookback_days: 'thirty', windows: 'none' })));
    await page.goto('/');
    await expect(page.getByTestId('contract-row')).toHaveCount(usd.contracts.length);
    await expect(page.getByTestId('spot-last')).toHaveText('50.8367');

    await page.goto('/spot/USDTRY');
    await expect(page.getByTestId('spot-last')).toHaveText('50.8367');
    await expect(page.getByTestId('spot-heading-history')).toHaveText('History');
    await expect(page.getByTestId('alert-heading')).toBeVisible();
    await expect(page.getByTestId('spot-pace')).toHaveCount(0);
  });

  test('a malformed window is skipped and the others stay in published order', async ({ page }) => {
    await serveMarket(
      page,
      fixtureWithTrend((published) => {
        const windows = published.windows as Array<Record<string, unknown>>;
        return { ...published, windows: [windows[0], { ...windows[1], start_spot: 'n/a' }, null, windows[2]] };
      }),
    );
    await page.goto('/spot/USDTRY');
    await expect(page.getByTestId('spot-pace-window-title')).toHaveText(['365-day lookback · 19.75% / yr', '30-day lookback · 19.66% / yr']);
  });
});

test.describe('in tr-TR', () => {
  test.use({ locale: 'tr-TR' });

  test('writes the pace and the spots with Turkish separators without changing a digit', async ({ page }) => {
    const turkish = { decimal: ',', grouping: '.' } as const;
    await page.goto('/spot/USDTRY');

    await expect(page.getByTestId('spot-pace-headline-text')).toHaveText('22,18% / yr over a 180-day lookback');
    await expect(page.getByTestId('spot-pace-headline')).toHaveAttribute(
      'aria-label',
      inSeparators(turkish, () => spotPaceHeadlineLabel(trend, usd.priceDigits)),
    );
    const windows = page.getByTestId('spot-pace-window');
    await expect(windows.getByTestId('spot-pace-window-title')).toHaveText(
      inSeparators(turkish, () => trend.windows.map((window) => spotPaceWindowTitle(window))),
    );
    await expect(windows.getByTestId('spot-pace-window-title').first()).toHaveText('365-day lookback · 19,75% / yr');
    await expect(windows.getByTestId('spot-pace-window-range')).toHaveText(
      inSeparators(turkish, () => trend.windows.map((window) => spotPaceWindowRange(window, usd.priceDigits))),
    );
    await expect(windows.getByTestId('spot-pace-window-range').first()).toHaveText('1 Dec 2025 42,4519 → 1 Dec 2026 50,8367');
    await expect(windows.first()).toHaveAttribute(
      'aria-label',
      '365-day lookback: 19,75% a year, from 42,4519 on 1 Dec 2025 to 50,8367 on 1 Dec 2026.',
    );
  });
});
