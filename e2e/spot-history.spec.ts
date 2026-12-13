/**
 * The spot screen's "History" section: the spot futuresyield published with each archived close of
 * the market, from the same history archive as the contract screens (answered from
 * `src/data/market/fixtures/history.USDTRY.trimmed.json`, every other market with an empty archive;
 * see `fixture.ts`). React Native Web renders the adjustable chart as `role="slider"` with the value
 * as `aria-valuetext`; stepping itself is covered by `src/lib/contract-history.test.ts` and checked on
 * an iOS simulator (AGENTS.md).
 */

import type { Locator, Page } from '@playwright/test';

import { parseMarketHistory } from '../src/data/market/history.ts';
import { HISTORY_BASE_URL, historyUrl } from '../src/data/market/history-load.ts';
import {
  HISTORY_READOUT_HINT,
  HISTORY_SAVED_COPY,
  HISTORY_UNAVAILABLE,
  historyAccessibilityLabel,
  historyReadoutOf,
  NOT_ENOUGH_CLOSES,
  spotHistoryOf,
} from '../src/lib/contract-history.ts';
import { DEFAULT_SEPARATORS, setNumberSeparators } from '../src/lib/separators.ts';
import { expect, HISTORY_BODY, test } from './fixture.ts';

const history = parseMarketHistory(JSON.parse(HISTORY_BODY), 'USDTRY');
const CAPTION = "futuresyield's spot reference at each end-of-day close, latest 1 Dec 2026.";

/** USD/TRY's archived spot closes as the chart's points carry them, in date order. */
const published = spotHistoryOf(history).series.points.flatMap((point) =>
  point.value === null ? [] : [{ date: point.date, price: point.value }],
);

/** The read-out text for the published close at `index`. */
function readoutFor(index: number): string {
  const point = published[index];
  if (point === undefined) throw new Error(`No published spot close ${index}`);
  return historyReadoutOf(point, spotHistoryOf(history).measure).text;
}

/** The page position of every published close on the chart, read from the line's path, in date order. */
async function pointPositions(page: Page): Promise<Array<{ x: number; y: number }>> {
  const line = page.getByTestId('history-chart-line');
  await expect(line).toHaveAttribute('d', /^M/);
  const box = await page.getByTestId('history-chart-svg').boundingBox();
  if (box === null) throw new Error('The chart is not on screen');
  const d = (await line.getAttribute('d')) ?? '';
  return [...d.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map((m) => ({
    x: box.x + Number(m[1]),
    y: box.y + Number(m[2]),
  }));
}

/** Asserts that `first` is laid out above `second`. */
async function expectAbove(first: Locator, second: Locator) {
  const a = await first.boundingBox();
  const b = await second.boundingBox();
  expect(a).not.toBeNull();
  expect(b).not.toBeNull();
  expect(a!.y + a!.height).toBeLessThanOrEqual(b!.y + 0.5);
}

/** The fixture's archive for another market, with its spot scaled by `factor` and its price digits set. */
function archiveFor(market: string, factor: number, priceDigits: number): string {
  const raw = JSON.parse(HISTORY_BODY);
  raw.market = market;
  for (const day of raw.days) {
    day.market.key = market;
    day.market.spot.last = Math.round(day.market.spot.last * factor * 10_000) / 10_000;
    day.market.price_digits = priceDigits;
  }
  return JSON.stringify(raw);
}

test('the USD/TRY spot screen charts the archived spot between the spot header and the Alert section', async ({ page }) => {
  await page.goto('/spot/USDTRY');

  const heading = page.getByTestId('spot-heading-history');
  await expect(heading).toHaveText('History');
  await expect(heading).toHaveAttribute('role', 'heading');
  const chart = page.getByTestId('history-chart');
  await expect(chart).toHaveAttribute('role', 'slider');
  await expect(chart).toHaveAttribute(
    'aria-label',
    historyAccessibilityLabel(spotHistoryOf(history).series, spotHistoryOf(history).measure),
  );
  await expect(chart).toHaveAttribute('aria-label', 'Spot at 8 closes from 10 Nov to 1 Dec 2026, lowest 50.1823, highest 50.8367');
  await expect(chart).not.toHaveAttribute('aria-valuetext', /.*/);
  await expect(page.getByTestId('history-chart-y-label')).toHaveText(['50.8367', '50.1823']);
  // 10 and 11 Nov were captured after midnight: kept, so the chart starts on 10 Nov.
  await expect(page.getByTestId('history-chart-x-label')).toHaveText(['10 Nov 2026', '1 Dec 2026']);
  const path = await page.getByTestId('history-chart-line').getAttribute('d');
  expect(path?.match(/[ML]/g)).toEqual(['M', 'L', 'L', 'L', 'L', 'L', 'L', 'L']);
  await expect(page.getByTestId('history-caption')).toHaveText([CAPTION]);
  await expect(page.getByTestId('history-readout-hint')).toHaveText(HISTORY_READOUT_HINT);
  // No Yield/Price switch: the spot has only a price.
  await expect(page.getByTestId('history-curve-yield')).toHaveCount(0);
  await expect(page.getByRole('slider')).toHaveCount(1);

  // The spot header, its update time, then History, then the Alert section.
  await expectAbove(page.getByTestId('spot-header'), heading);
  await expectAbove(page.getByTestId('spot-updated'), heading);
  await expectAbove(page.getByTestId('spot-history'), page.getByTestId('alert-heading'));
  await expect(page.getByTestId('spot-last')).toHaveText('50.8367');
});

test('a tap reads a close, tapping it again clears it, and a horizontal drag scrubs', async ({ page }) => {
  await page.goto('/spot/USDTRY');
  const chart = page.getByTestId('history-chart');
  const positions = await pointPositions(page);
  expect(positions).toHaveLength(published.length);
  const last = positions.length - 1;

  await page.mouse.click(positions[last]!.x, positions[last]!.y);
  await expect(page.getByTestId('history-readout')).toHaveText('1 Dec 2026 · 50.8367');
  await expect(page.getByTestId('history-readout')).toHaveAttribute('aria-label', 'Spot on 1 Dec 2026: 50.8367');
  await expect(chart).toHaveAttribute('aria-valuetext', 'Spot on 1 Dec 2026: 50.8367');
  await expect(page.getByTestId('history-chart-selected')).toHaveCount(1);

  // A late-captured close is read like any other.
  await page.mouse.click(positions[0]!.x, positions[0]!.y);
  await expect(page.getByTestId('history-readout')).toHaveText('10 Nov 2026 · 50.1823');

  await page.mouse.click(positions[0]!.x, positions[0]!.y);
  await expect(page.getByTestId('history-readout-hint')).toHaveText(HISTORY_READOUT_HINT);
  await expect(page.getByTestId('history-chart-selected')).toHaveCount(0);
  await expect(chart).not.toHaveAttribute('aria-valuetext', /.*/);

  const y = positions[0]!.y;
  await page.mouse.move(positions[0]!.x, y);
  await page.mouse.down();
  await page.mouse.move(positions[2]!.x, y, { steps: 8 });
  await expect(page.getByTestId('history-readout')).toHaveText(readoutFor(2));
  await page.mouse.move(positions[last]!.x + 40, y, { steps: 12 });
  await page.mouse.up();
  await expect(page.getByTestId('history-readout')).toHaveText(readoutFor(last));
});

test('a mostly vertical drag on the chart leaves the selection as it was', async ({ page }) => {
  await page.goto('/spot/USDTRY');
  const positions = await pointPositions(page);
  const box = (await page.getByTestId('history-chart-svg').boundingBox())!;
  await page.mouse.click(positions[1]!.x, positions[1]!.y);
  await expect(page.getByTestId('history-readout')).toHaveText(readoutFor(1));

  const x = positions[4]!.x;
  await page.mouse.move(x, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(x + 15, box.y + box.height - 10, { steps: 10 });
  await page.mouse.up();
  await expect(page.getByTestId('history-readout')).toHaveText(readoutFor(1));
});

test('the board downloads no archive; the spot screen downloads it once, shared with its contract screens', async ({
  page,
  feed,
}) => {
  await page.goto('/');
  await expect(page.getByTestId('spot-alert-button')).toBeVisible();
  await page.waitForTimeout(500);
  expect(feed.historyRequests).toEqual([]);

  await page.getByTestId('spot-alert-button').click();
  await expect(page).toHaveURL(/\/spot\/USDTRY$/);
  await expect(page.getByTestId('history-chart')).toBeVisible();
  expect(feed.historyRequests).toEqual([historyUrl('USDTRY')]);

  // A contract of the same market charts from the same download.
  await page.goBack();
  await page.getByTestId('contract-row').first().click();
  await expect(page.getByTestId('contract-history')).toBeVisible();
  await expect(page.getByTestId('history-chart')).toBeVisible();
  await expect(page.getByTestId('history-loading')).toHaveCount(0);

  // And back on the spot screen, still nothing new.
  await page.goBack();
  await page.getByTestId('spot-alert-button').click();
  await expect(page.getByTestId('history-chart')).toBeVisible();
  await page.waitForTimeout(300);
  expect(feed.historyRequests).toEqual([historyUrl('USDTRY')]);
});

test('every market has its spot chart: EUR/TRY and XAU/TRY in their own price digits', async ({ page, feed }) => {
  feed.serveHistory({ body: archiveFor('XAUTRY', 120, 2) });
  await page.goto('/spot/XAUTRY');
  await expect(page.getByTestId('spot-heading-history')).toHaveText('History');
  await expect(page.getByTestId('history-chart-y-label')).toHaveText(['6,100.40', '6,021.88']);
  expect(feed.historyRequests).toEqual([historyUrl('XAUTRY')]);

  feed.serveHistory({ body: archiveFor('EURTRY', 1.16, 4) });
  await page.goto('/spot/EURTRY');
  await expect(page.getByTestId('history-chart-y-label')).toHaveText(['58.9705', '58.2115']);
  await expect(page.getByTestId('history-caption')).toHaveText([CAPTION]);
});

test('an archive with fewer than two spot closes says so instead of a chart', async ({ page }) => {
  // The fixture answers EUR/TRY with an empty archive.
  await page.goto('/spot/EURTRY');
  await expect(page.getByTestId('history-not-enough')).toHaveText(NOT_ENOUGH_CLOSES);
  await expect(page.getByTestId('history-chart')).toHaveCount(0);
  await expect(page.getByTestId('history-readout-hint')).toHaveCount(0);
  await expect(page.getByTestId('history-caption')).toHaveText([
    "futuresyield's spot reference at each end-of-day close.",
  ]);
  await expect(page.getByTestId('alert-heading')).toBeVisible();
});

test.describe('when the archive fails', () => {
  test.use({ allowedConsoleErrors: [/^Failed to load resource: the server responded with a status of 503/] });

  test('"History unavailable." and a working "Try again", with the spot and its Alert section intact', async ({
    page,
    feed,
  }) => {
    feed.serveHistory({ status: 503 });
    await page.goto('/spot/USDTRY');

    await expect(page.getByTestId('history-unavailable')).toContainText(HISTORY_UNAVAILABLE);
    await expect(page.getByTestId('history-chart')).toHaveCount(0);
    await expect(page.getByTestId('spot-last')).toHaveText('50.8367');
    await expect(page.getByTestId('alert-heading')).toBeVisible();

    feed.serveHistory('fixture');
    await page.getByTestId('history-retry').click();
    await expect(page.getByTestId('history-chart')).toBeVisible();
    await expect(page.getByTestId('history-unavailable')).toHaveCount(0);
    expect(feed.historyRequests).toHaveLength(2);
  });
});

test('the spot and Alert section show while the archive is still loading', async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(`${HISTORY_BASE_URL}**`, async (route) => {
    await held;
    await route.fulfill({ status: 200, contentType: 'application/json', body: HISTORY_BODY });
  });
  await page.goto('/spot/USDTRY');
  await expect(page.getByTestId('history-loading')).toBeVisible();
  await expect(page.getByTestId('spot-last')).toHaveText('50.8367');
  await expect(page.getByTestId('alert-heading')).toBeVisible();
  release();
  await expect(page.getByTestId('history-chart')).toBeVisible();
  await expect(page.getByTestId('history-loading')).toHaveCount(0);
});

test.describe('offline after one good load', () => {
  test.use({ allowedConsoleErrors: [/^Failed to load resource: net::ERR_INTERNET_DISCONNECTED$/] });

  test('shows the saved chart and says it is a saved copy', async ({ page, feed }) => {
    await page.goto('/spot/USDTRY');
    await expect(page.getByTestId('history-chart')).toBeVisible();
    await expect(page.getByTestId('history-caption')).toHaveText([CAPTION]);
    // Give the archive's cache write a moment.
    await page.waitForTimeout(300);

    feed.goOffline();
    const before = feed.historyRequests.length;
    await page.reload();

    await expect(page.getByTestId('history-chart')).toBeVisible();
    await expect(page.getByTestId('history-chart-y-label')).toHaveText(['50.8367', '50.1823']);
    await expect(page.getByTestId('history-caption')).toHaveText([CAPTION, HISTORY_SAVED_COPY]);
    expect(feed.historyRequests.length).toBeGreaterThan(before);
  });
});

test.describe('when the archive arrives after the saved copy', () => {
  /** The fixture with the spot on `date` replaced (a malformed value makes the whole day unreadable). */
  function withSpot(date: string, value: unknown): string {
    const raw = JSON.parse(HISTORY_BODY);
    for (const day of raw.days) if (day.date === date) day.market.spot.last = value;
    return JSON.stringify(raw);
  }

  /** Loads once (saving the archive), reloads with the refresh held back, selects 18 Nov, then lets it answer `body`. */
  async function selectThenRefresh(page: Page, body: string) {
    await page.goto('/spot/USDTRY');
    await expect(page.getByTestId('history-chart-line')).toHaveAttribute('d', /^M/);
    await page.waitForTimeout(300);

    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(`${HISTORY_BASE_URL}**`, async (route) => {
      await held;
      await route.fulfill({ status: 200, contentType: 'application/json', body });
    });
    await page.reload();
    const positions = await pointPositions(page);
    await page.mouse.click(positions[6]!.x, positions[6]!.y);
    await expect(page.getByTestId('history-readout')).toHaveText('18 Nov 2026 · 50.4235');
    release();
  }

  test('a refresh keeps the selected close while it still has a published spot, with its new value', async ({ page }) => {
    await selectThenRefresh(page, withSpot('2026-11-18', 50.5));
    await expect(page.getByTestId('history-readout')).toHaveText('18 Nov 2026 · 50.5000');
    await expect(page.getByTestId('history-chart-selected')).toHaveCount(1);
  });

  test('a refresh clears the selection when its close is gone', async ({ page }) => {
    await selectThenRefresh(page, withSpot('2026-11-18', 'x'));
    await expect(page.getByTestId('history-chart-x-label')).toHaveText(['10 Nov 2026', '1 Dec 2026']);
    await expect(page.getByTestId('history-readout-hint')).toHaveText(HISTORY_READOUT_HINT);
    await expect(page.getByTestId('history-chart-selected')).toHaveCount(0);
  });
});

test.describe('in Turkish', () => {
  test.use({ locale: 'tr-TR' });

  test('labels, the summary and the read-out use the device’s separators', async ({ page }) => {
    setNumberSeparators({ decimal: ',', grouping: '.' });
    let label: string;
    try {
      label = historyAccessibilityLabel(spotHistoryOf(history).series, spotHistoryOf(history).measure);
    } finally {
      setNumberSeparators(DEFAULT_SEPARATORS);
    }
    expect(label).toBe('Spot at 8 closes from 10 Nov to 1 Dec 2026, lowest 50,1823, highest 50,8367');
    await page.goto('/spot/USDTRY');
    await expect(page.getByTestId('history-chart-y-label')).toHaveText(['50,8367', '50,1823']);
    await expect(page.getByTestId('history-chart')).toHaveAttribute('aria-label', label);
    const positions = await pointPositions(page);
    await page.mouse.click(positions[7]!.x, positions[7]!.y);
    await expect(page.getByTestId('history-readout')).toHaveText('1 Dec 2026 · 50,8367');
    await expect(page.getByTestId('history-chart')).toHaveAttribute('aria-valuetext', 'Spot on 1 Dec 2026: 50,8367');
  });
});
