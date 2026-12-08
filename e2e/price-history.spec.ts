/**
 * The Yield/Price switch in a contract's "History" section, and its Price view: the contract's
 * published last price at each archived close (answered from
 * `src/data/market/fixtures/history.USDTRY.trimmed.json`, see `fixture.ts`). The Yield view is covered
 * by `contract-history.spec.ts` and `history-readout.spec.ts`; stepping by VoiceOver by
 * `src/lib/contract-history.test.ts`.
 */

import type { Page } from '@playwright/test';

import { CURVE_PREFERENCE_KEY, HISTORY_CURVE_PREFERENCE_KEY } from '../src/data/market/curve-preference.ts';
import { HISTORY_BASE_URL } from '../src/data/market/history-load.ts';
import { parseMarketHistory } from '../src/data/market/history.ts';
import {
  contractHistorySeries,
  contractPriceSeries,
  HISTORY_READOUT_HINT,
  historyAccessibilityLabel,
  NOT_ENOUGH_CLOSES,
  priceMeasure,
  YIELD_MEASURE,
} from '../src/lib/contract-history.ts';
import { expect, HISTORY_BODY, test } from './fixture.ts';

const history = parseMarketHistory(JSON.parse(HISTORY_BODY), 'USDTRY');
const PRICE = priceMeasure(4);
const CAPTION = "End-of-day closes from futuresyield's history archive, latest 1 Dec 2026.";
const LEFT_OUT = "2 closes captured after midnight aren't shown.";

/** Switches the history chart to `curve` and waits until it shows. */
async function showHistory(page: Page, curve: 'yield' | 'price') {
  await page.getByTestId(`history-curve-tab-${curve}`).click();
  await expect(page.getByTestId(`history-curve-tab-${curve}`)).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId(`history-curve-tab-${curve === 'price' ? 'yield' : 'price'}`)).toHaveAttribute(
    'aria-selected',
    'false',
  );
}

/** The page position of every drawn close on the history chart, read from the line's path, in date order. */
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

test('opens on Yield, with a Yield/Price switch under the "History" heading', async ({ page }) => {
  await page.goto('/contract/USDTRY/USDTRYZ2026');
  await expect(page.getByRole('heading', { name: 'History', exact: true })).toBeVisible();
  const yieldTab = page.getByTestId('history-curve-tab-yield');
  const priceTab = page.getByTestId('history-curve-tab-price');
  await expect(yieldTab).toHaveAttribute('aria-selected', 'true');
  await expect(priceTab).toHaveAttribute('aria-selected', 'false');
  await expect(yieldTab).toHaveAttribute('role', 'tab');
  await expect(yieldTab).toHaveAttribute('aria-label', 'Yield history');
  await expect(priceTab).toHaveAttribute('aria-label', 'Price history');
  await expect(yieldTab).toHaveText('Yield');
  await expect(priceTab).toHaveText('Price');
  // The yield view as before.
  await expect(page.getByTestId('history-chart')).toHaveAttribute(
    'aria-label',
    historyAccessibilityLabel(contractHistorySeries(history, 'USDTRYZ2026'), YIELD_MEASURE),
  );
  await expect(page.getByTestId('history-caption')).toHaveText([CAPTION, LEFT_OUT]);
  // The switch sits between the heading and the chart.
  const heading = (await page.getByTestId('detail-heading-history').boundingBox())!;
  const switcher = (await page.getByTestId('history-curve-switcher').boundingBox())!;
  const chart = (await page.getByTestId('history-chart').boundingBox())!;
  expect(switcher.y).toBeGreaterThanOrEqual(heading.y + heading.height - 1);
  expect(chart.y).toBeGreaterThan(switcher.y + switcher.height - 1);
});

test('Price charts the published last price at every archived close, late-captured closes included', async ({ page }) => {
  await page.goto('/contract/USDTRY/USDTRYZ2026');
  await showHistory(page, 'price');

  const chart = page.getByTestId('history-chart');
  await expect(chart).toHaveAttribute('role', 'slider');
  await expect(chart).toHaveAttribute('aria-label', historyAccessibilityLabel(contractPriceSeries(history, 'USDTRYZ2026'), PRICE));
  await expect(chart).toHaveAttribute(
    'aria-label',
    'Last price at 8 closes from 10 Nov to 1 Dec 2026, lowest 52.1200, highest 52.2720',
  );
  await expect(page.getByTestId('history-chart-y-label')).toHaveText(['52.2720', '52.1200']);
  // 10 and 11 Nov, captured after midnight, are drawn here: eight closes in one line.
  await expect(page.getByTestId('history-chart-x-label')).toHaveText(['10 Nov 2026', '1 Dec 2026']);
  const path = await page.getByTestId('history-chart-line').getAttribute('d');
  expect(path?.match(/[ML]/g)).toEqual(['M', 'L', 'L', 'L', 'L', 'L', 'L', 'L']);
  // Nothing is left out, so no "captured after midnight" line.
  await expect(page.getByTestId('history-caption')).toHaveText([CAPTION]);
  // Still the screen's only adjustable element.
  await expect(page.getByRole('slider')).toHaveCount(1);
});

test('tap and scrub read a close\'s published price; a missing price is never selected', async ({ page }) => {
  await page.goto('/contract/USDTRY/USDTRYZ2026');
  await showHistory(page, 'price');
  await expect(page.getByTestId('history-readout-hint')).toHaveText(HISTORY_READOUT_HINT);

  let positions = await pointPositions(page);
  expect(positions).toHaveLength(8);
  await page.mouse.click(positions[7]!.x, positions[7]!.y);
  await expect(page.getByTestId('history-readout')).toHaveText('1 Dec 2026 · 52.1200');
  await expect(page.getByTestId('history-readout')).toHaveAttribute('aria-label', 'Last price on 1 Dec 2026: 52.1200');
  await expect(page.getByTestId('history-chart')).toHaveAttribute('aria-valuetext', 'Last price on 1 Dec 2026: 52.1200');
  await expect(page.getByTestId('history-chart-selected')).toHaveCount(1);

  // A late-captured close is selectable here.
  await page.mouse.click(positions[0]!.x, positions[0]!.y);
  await expect(page.getByTestId('history-readout')).toHaveText('10 Nov 2026 · 52.2220');

  // A horizontal drag scrubs along the line.
  await page.mouse.move(positions[0]!.x, positions[0]!.y);
  await page.mouse.down();
  await page.mouse.move(positions[2]!.x, positions[0]!.y, { steps: 10 });
  await expect(page.getByTestId('history-readout')).toHaveText('12 Nov 2026 · 52.2720');
  await page.mouse.up();

  // USDTRYK2027 has no published price on 17 Nov: scrubbing across never reads it.
  await page.goto('/contract/USDTRY/USDTRYK2027');
  await expect(page.getByTestId('history-curve-tab-price')).toHaveAttribute('aria-selected', 'true');
  positions = await pointPositions(page);
  expect(positions).toHaveLength(7);
  const linePath = await page.getByTestId('history-chart-line').getAttribute('d');
  expect(linePath?.match(/[ML]/g)).toEqual(['M', 'L', 'L', 'L', 'L', 'M', 'L']);
  const seen = new Set<string>();
  await page.mouse.click(positions[0]!.x, positions[0]!.y);
  await page.mouse.move(positions[0]!.x, positions[0]!.y);
  await page.mouse.down();
  for (let x = positions[0]!.x + 10; x <= positions[6]!.x; x += 6) {
    await page.mouse.move(x, positions[0]!.y);
    seen.add((await page.getByTestId('history-readout').textContent()) ?? '');
  }
  await page.mouse.up();
  expect([...seen].some((text) => text.includes('17 Nov 2026'))).toBe(false);
  expect(seen).toContain('16 Nov 2026 · 58.6000');
  expect(seen).toContain('18 Nov 2026 · 58.6000');
});

test('switching between Yield and Price clears the selection', async ({ page }) => {
  await page.goto('/contract/USDTRY/USDTRYZ2026');
  let positions = await pointPositions(page);
  await page.mouse.click(positions[5]!.x, positions[5]!.y);
  await expect(page.getByTestId('history-readout')).toHaveText('1 Dec 2026 · 35.44%');

  await showHistory(page, 'price');
  await expect(page.getByTestId('history-readout-hint')).toHaveText(HISTORY_READOUT_HINT);
  await expect(page.getByTestId('history-chart-selected')).toHaveCount(0);
  await expect(page.getByTestId('history-chart')).not.toHaveAttribute('aria-valuetext', /.*/);

  positions = await pointPositions(page);
  await page.mouse.click(positions[7]!.x, positions[7]!.y);
  await expect(page.getByTestId('history-readout')).toHaveText('1 Dec 2026 · 52.1200');

  await showHistory(page, 'yield');
  await expect(page.getByTestId('history-readout-hint')).toHaveText(HISTORY_READOUT_HINT);
  await expect(page.getByTestId('history-chart-selected')).toHaveCount(0);
  await expect(page.getByTestId('history-chart-y-label')).toHaveText(['35.44%', '32.16%']);
  await expect(page.getByTestId('history-caption')).toHaveText([CAPTION, LEFT_OUT]);
});

test('the choice survives a relaunch under its own key, and the board\'s switch is untouched', async ({ page }) => {
  await page.goto('/contract/USDTRY/USDTRYZ2026');
  await showHistory(page, 'price');
  await expect
    .poll(() => page.evaluate((key) => window.localStorage.getItem(key), HISTORY_CURVE_PREFERENCE_KEY))
    .toBe('{"curve":"price"}');
  expect(await page.evaluate((key) => window.localStorage.getItem(key), CURVE_PREFERENCE_KEY)).toBeNull();

  await page.reload();
  await expect(page.getByTestId('history-curve-tab-price')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('history-chart-y-label')).toHaveText(['52.2720', '52.1200']);

  // Another contract opens on Price too.
  await page.goto('/contract/USDTRY/USDTRYK2027');
  await expect(page.getByTestId('history-curve-tab-price')).toHaveAttribute('aria-selected', 'true');

  // The board still opens on its own choice, Yield.
  await page.goto('/');
  await expect(page.getByTestId('curve-tab-yield')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('yield-curve')).toBeVisible();

  // And the board's choice never changes the history chart's.
  await page.getByTestId('curve-tab-price').click();
  await page.getByTestId('curve-tab-yield').click();
  await expect
    .poll(() => page.evaluate((key) => window.localStorage.getItem(key), CURVE_PREFERENCE_KEY))
    .toBe('{"curve":"yield"}');
  await page.goto('/contract/USDTRY/USDTRYZ2026');
  await expect(page.getByTestId('history-curve-tab-price')).toHaveAttribute('aria-selected', 'true');

  await showHistory(page, 'yield');
  await page.reload();
  await expect(page.getByTestId('history-curve-tab-yield')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('history-chart-y-label')).toHaveText(['35.44%', '32.16%']);
});

test('a corrupt stored choice opens on Yield', async ({ page }) => {
  await page.goto('/contract/USDTRY/USDTRYZ2026');
  await expect(page.getByTestId('history-chart')).toBeVisible();
  await page.evaluate((key) => window.localStorage.setItem(key, '{"curve":"spot"'), HISTORY_CURVE_PREFERENCE_KEY);
  await page.reload();
  await expect(page.getByTestId('history-curve-tab-yield')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('history-chart-y-label')).toHaveText(['35.44%', '32.16%']);
});

test('a contract with fewer than two published prices says so in the Price view', async ({ page }) => {
  await page.goto('/contract/USDTRY/USDTRYH2028');
  await showHistory(page, 'price');
  await expect(page.getByTestId('history-not-enough')).toHaveText(NOT_ENOUGH_CLOSES);
  await expect(page.getByTestId('history-chart')).toHaveCount(0);
  await expect(page.getByTestId('history-caption')).toHaveText([CAPTION]);
  await expect(page.getByRole('slider')).toHaveCount(0);
});

test.describe('when the archive arrives after the saved copy', () => {
  type RawContract = { symbol: string; last: number | null; annualized_yield_percent: number | null };
  type RawHistory = { days: Array<{ date: string; market: { contracts: RawContract[] } }> };

  /** The fixture with USDTRYZ2026's values on 18 Nov changed. */
  function with18Nov(change: Partial<RawContract>): string {
    const raw = JSON.parse(HISTORY_BODY) as RawHistory;
    for (const day of raw.days) {
      if (day.date !== '2026-11-18') continue;
      for (const contract of day.market.contracts) {
        if (contract.symbol === 'USDTRYZ2026') Object.assign(contract, change);
      }
    }
    return JSON.stringify(raw);
  }

  /**
   * Loads the Price view once (saving the archive and the choice), then reloads it with the refresh
   * held back, selects 18 Nov on the saved copy, and lets the refresh answer `body`.
   */
  async function selectThenRefresh(page: Page, body: string) {
    await page.goto('/contract/USDTRY/USDTRYZ2026');
    await showHistory(page, 'price');
    await expect(page.getByTestId('history-chart-line')).toHaveAttribute('d', /^M/);
    // Give the archive's and the choice's writes a moment, so the reload opens on the saved copy.
    await page.waitForTimeout(300);

    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    // Registered after the shared fixture's route, so it answers the archive first.
    await page.route(`${HISTORY_BASE_URL}**`, async (route) => {
      await held;
      await route.fulfill({ status: 200, contentType: 'application/json', body });
    });
    await page.reload();
    await expect(page.getByTestId('history-curve-tab-price')).toHaveAttribute('aria-selected', 'true');
    const positions = await pointPositions(page);
    await page.mouse.click(positions[6]!.x, positions[6]!.y);
    await expect(page.getByTestId('history-readout')).toHaveText('18 Nov 2026 · 52.2320');
    release();
  }

  test('a refresh keeps the selection while its close still has a published price, even without a yield', async ({ page }) => {
    await selectThenRefresh(page, with18Nov({ last: 52.3, annualized_yield_percent: null }));
    await expect(page.getByTestId('history-readout')).toHaveText('18 Nov 2026 · 52.3000');
    await expect(page.getByTestId('history-chart-selected')).toHaveCount(1);
  });

  test('a refresh clears the selection when its close loses its published price', async ({ page }) => {
    await selectThenRefresh(page, with18Nov({ last: null }));
    await expect(page.getByTestId('history-chart-line')).toHaveAttribute('d', /^M[^M]+M/);
    await expect(page.getByTestId('history-readout-hint')).toHaveText(HISTORY_READOUT_HINT);
    await expect(page.getByTestId('history-chart-selected')).toHaveCount(0);
  });
});

test.describe('in Turkish', () => {
  test.use({ locale: 'tr-TR' });

  test('the price labels and read-out use the device’s separators', async ({ page }) => {
    await page.goto('/contract/USDTRY/USDTRYZ2026');
    await showHistory(page, 'price');
    await expect(page.getByTestId('history-chart-y-label')).toHaveText(['52,2720', '52,1200']);
    const positions = await pointPositions(page);
    await page.mouse.click(positions[7]!.x, positions[7]!.y);
    await expect(page.getByTestId('history-readout')).toHaveText('1 Dec 2026 · 52,1200');
  });
});
