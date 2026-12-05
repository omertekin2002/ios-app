import { readFileSync } from 'node:fs';
import path from 'node:path';

import type { Page } from '@playwright/test';

import { FUNDS_URL } from '../src/data/funds/fetch.ts';
import type { PricePoint } from '../src/data/funds/schema.ts';
import { findFund } from '../src/lib/fund-detail.ts';
import { PRICE_READOUT_HINT, priceChartAccessibilityLabel, priceReadoutOf } from '../src/lib/price-chart.ts';
import { expect, fundsFixture, test } from './fixture.ts';

/** `code`'s published prices (a missing price left out), in date order. */
function publishedOf(code: string, series?: readonly PricePoint[]): Array<{ date: string; price: number }> {
  const history = series ?? findFund(fundsFixture, code)?.priceHistory;
  if (history === undefined) throw new Error(`The fixture has no fund ${code}`);
  return history.flatMap((point) => (point.price === null ? [] : [{ date: point.date, price: point.price }]));
}

/** The read-out text for `code`'s published day at `index`. */
function readoutFor(code: string, index: number): string {
  const point = publishedOf(code)[index];
  if (point === undefined) throw new Error(`${code} has no published price ${index}`);
  return priceReadoutOf(point).text;
}

/** The page position of every published price on the chart, read from the line's path, in date order. */
async function pointPositions(page: Page): Promise<Array<{ x: number; y: number }>> {
  const line = page.getByTestId('price-chart-line');
  await expect(line).toHaveAttribute('d', /^M/);
  const box = await page.getByTestId('price-chart-svg').boundingBox();
  if (box === null) throw new Error('The chart is not on screen');
  const d = (await line.getAttribute('d')) ?? '';
  return [...d.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map((m) => ({
    x: box.x + Number(m[1]),
    y: box.y + Number(m[2]),
  }));
}

/** The chart's guide line's x, in the chart's own coordinates. */
function guideX(page: Page) {
  return page.getByTestId('price-chart-guide').getAttribute('x1');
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

test('shows the hint until a day is selected, then the published date and price with every digit', async ({ page }) => {
  await page.goto('/fund/AAL');
  await expect(page.getByTestId('price-readout-hint')).toHaveText(PRICE_READOUT_HINT);
  await expect(page.getByTestId('price-readout')).toHaveCount(0);
  await expect(page.getByTestId('price-chart-guide')).toHaveCount(0);

  const positions = await pointPositions(page);
  expect(positions).toHaveLength(publishedOf('AAL').length);
  const svgBox = (await page.getByTestId('price-chart-svg').boundingBox())!;

  await page.mouse.click(positions[0]!.x, positions[0]!.y);
  await expect(page.getByTestId('price-readout')).toHaveText('27 Nov 2026 · 3.784365');
  await expect(page.getByTestId('price-readout')).toHaveAttribute('aria-label', 'Price on 27 Nov 2026: 3.784365');
  await expect(page.getByTestId('price-readout-hint')).toHaveCount(0);
  expect(Number(await guideX(page))).toBeCloseTo(positions[0]!.x - svgBox.x, 1);
  await expect(page.getByTestId('price-chart-selected')).toHaveCount(1);

  await page.mouse.click(positions[2]!.x, positions[2]!.y);
  await expect(page.getByTestId('price-readout')).toHaveText(readoutFor('AAL', 2));

  const last = positions.length - 1;
  await page.mouse.click(positions[last]!.x, positions[last]!.y);
  // The same price the "Latest price" row shows.
  await expect(page.getByTestId('price-readout')).toHaveText('3 Dec 2026 · 3.803447');
  await expect(page.getByTestId('detail-value-latest-price')).toHaveText('3.803447 on 2026-12-03');

  // The chart keeps its one-sentence label (now on an adjustable element, a slider on the web), and
  // the read-out is plain text, not a button.
  const fund = findFund(fundsFixture, 'AAL')!;
  await expect(page.getByTestId('price-chart')).toHaveAttribute('role', 'slider');
  await expect(page.getByTestId('price-chart')).toHaveAttribute('aria-label', priceChartAccessibilityLabel(fund.priceHistory));
  await expect(page.getByTestId('price-readout')).not.toHaveAttribute('role', 'button');
});

test('a touch at or beyond the plot\'s edges selects the first or last published day', async ({ page }) => {
  await page.goto('/fund/AAL');
  const positions = await pointPositions(page);
  const box = (await page.getByTestId('price-chart-svg').boundingBox())!;
  const y = box.y + box.height / 2;

  // Over the price labels, left of the first day.
  await page.mouse.click(box.x + 4, y);
  await expect(page.getByTestId('price-readout')).toHaveText(readoutFor('AAL', 0));

  // In the right padding, past the last day.
  await page.mouse.click(box.x + box.width - 2, y);
  await expect(page.getByTestId('price-readout')).toHaveText(readoutFor('AAL', positions.length - 1));
});

test('tapping the selected day again clears the selection', async ({ page }) => {
  await page.goto('/fund/AAL');
  const positions = await pointPositions(page);
  await page.mouse.click(positions[1]!.x, positions[1]!.y);
  await expect(page.getByTestId('price-readout')).toHaveText(readoutFor('AAL', 1));

  await page.mouse.click(positions[1]!.x, positions[1]!.y);
  await expect(page.getByTestId('price-readout-hint')).toHaveText(PRICE_READOUT_HINT);
  await expect(page.getByTestId('price-chart-guide')).toHaveCount(0);
  await expect(page.getByTestId('price-chart-selected')).toHaveCount(0);
});

test('a drag from left to right scrubs along the line and ends on the last day', async ({ page }) => {
  await page.goto('/fund/AAL');
  const positions = await pointPositions(page);
  const first = positions[0]!;
  const y = first.y;

  await page.mouse.move(first.x, y);
  await page.mouse.down();
  // Pressing alone selects nothing yet: it may turn into a vertical scroll.
  await expect(page.getByTestId('price-readout-hint')).toHaveText(PRICE_READOUT_HINT);

  await page.mouse.move(positions[1]!.x, y, { steps: 5 });
  await expect(page.getByTestId('price-readout')).toHaveText(readoutFor('AAL', 1));
  await page.mouse.move(positions[3]!.x, y, { steps: 10 });
  await expect(page.getByTestId('price-readout')).toHaveText(readoutFor('AAL', 3));

  // Past the end of the chart: still the last day.
  await page.mouse.move(positions[positions.length - 1]!.x + 40, y, { steps: 10 });
  await page.mouse.up();
  await expect(page.getByTestId('price-readout')).toHaveText(readoutFor('AAL', positions.length - 1));
});

test('a mostly vertical drag on the chart leaves the selection as it was', async ({ page }) => {
  await page.goto('/fund/AAL');
  const positions = await pointPositions(page);
  const box = (await page.getByTestId('price-chart-svg').boundingBox())!;
  await page.mouse.click(positions[1]!.x, positions[1]!.y);
  await expect(page.getByTestId('price-readout')).toHaveText(readoutFor('AAL', 1));

  // Starts over another day and moves mostly down, with a little sideways drift.
  const x = positions[3]!.x;
  await page.mouse.move(x, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(x + 15, box.y + box.height - 10, { steps: 10 });
  await page.mouse.up();
  await expect(page.getByTestId('price-readout')).toHaveText(readoutFor('AAL', 1));
});

test('the read-out line keeps its height, so the chart and the rows below never move', async ({ page }) => {
  await page.goto('/fund/AAL');
  const positions = await pointPositions(page);
  const chartBefore = await page.getByTestId('price-chart-svg').boundingBox();
  const rowBefore = await page.getByTestId('detail-row-return-1m').boundingBox();

  await page.mouse.click(positions[2]!.x, positions[2]!.y);
  await expect(page.getByTestId('price-readout')).toBeVisible();
  expect(await page.getByTestId('price-chart-svg').boundingBox()).toEqual(chartBefore);
  expect(await page.getByTestId('detail-row-return-1m').boundingBox()).toEqual(rowBefore);
});

test('opening a different fund starts with no selection', async ({ page }) => {
  await page.goto('/funds');
  await page.getByTestId('fund-row').filter({ hasText: 'AAL' }).click();
  const positions = await pointPositions(page);
  await page.mouse.click(positions[0]!.x, positions[0]!.y);
  await expect(page.getByTestId('price-readout')).toHaveText(readoutFor('AAL', 0));

  await page.goBack();
  await page.getByTestId('fund-row').filter({ hasText: 'AFO' }).click();
  await expect(page).toHaveURL(/\/fund\/AFO$/);
  await expect(page.getByTestId('price-readout-hint')).toHaveText(PRICE_READOUT_HINT);
  await expect(page.getByTestId('price-chart-selected')).toHaveCount(0);

  // And back on the first fund, it starts over too.
  await page.goBack();
  await page.getByTestId('fund-row').filter({ hasText: 'AAL' }).click();
  await expect(page.getByTestId('price-readout-hint')).toHaveText(PRICE_READOUT_HINT);
});

test.describe('with a changing file', () => {
  type RawFund = { code: string; prices: Array<number | null> };
  const raw = JSON.parse(
    readFileSync(path.join(__dirname, '..', 'src', 'data', 'funds', 'fixtures', 'funds.trimmed.json'), 'utf8'),
  ) as { funds: RawFund[] };
  const full = JSON.stringify(raw);
  /** The same file with `code`'s prices replaced. */
  function withPrices(code: string, prices: Array<number | null>): string {
    return JSON.stringify({
      ...raw,
      funds: raw.funds.map((fund) => (fund.code === code ? { ...fund, prices } : fund)),
    });
  }
  const afoPrices = raw.funds.find((fund) => fund.code === 'AFO')!.prices;
  // AFO with its middle day (1 Dec 2026) missing.
  const afoGap = afoPrices.map((price, i) => (i === 2 ? null : price));
  let body = full;

  test.beforeEach(async ({ page, feed }) => {
    void feed;
    body = full;
    // Registered after the shared fixture's route, so it answers FUNDS_URL first.
    await page.route(FUNDS_URL, (route) => route.fulfill({ status: 200, contentType: 'application/json', body }));
  });

  test('a day with a missing price is never selected: a tap or scrub there picks a published neighbour', async ({ page }) => {
    body = withPrices('AFO', afoGap);
    await page.goto('/fund/AFO');
    const positions = await pointPositions(page);
    // Four published days, drawn as two segments.
    expect(positions).toHaveLength(4);
    const box = (await page.getByTestId('price-chart-svg').boundingBox())!;

    // Exactly over the missing day, halfway between its neighbours: the earlier one.
    const gapX = (positions[1]!.x + positions[2]!.x) / 2;
    await page.mouse.click(gapX, box.y + box.height / 2);
    await expect(page.getByTestId('price-readout')).toHaveText('30 Nov 2026 · 1.189679');
    // A little right of it: the later one.
    await page.mouse.click(gapX + 4, box.y + box.height / 2);
    await expect(page.getByTestId('price-readout')).toHaveText('2 Dec 2026 · 1.184531');

    // Scrubbing across the whole chart never reads the missing day.
    const seen = new Set<string>();
    await page.mouse.click(positions[0]!.x, positions[0]!.y);
    await page.mouse.move(positions[0]!.x, positions[0]!.y);
    await page.mouse.down();
    const end = positions[3]!.x;
    for (let x = positions[0]!.x + 10; x <= end; x += 6) {
      await page.mouse.move(x, positions[0]!.y);
      seen.add((await page.getByTestId('price-readout').textContent()) ?? '');
    }
    await page.mouse.up();
    expect([...seen].some((text) => text.includes('1 Dec 2026'))).toBe(false);
    expect(seen).toContain('30 Nov 2026 · 1.189679');
    expect(seen).toContain('2 Dec 2026 · 1.184531');
  });

  test('a refresh keeps the selected day while it still has a published price, with its new price', async ({ page }) => {
    await page.goto('/fund/AFO');
    const positions = await pointPositions(page);
    await page.mouse.click(positions[3]!.x, positions[3]!.y);
    await expect(page.getByTestId('price-readout')).toHaveText('2 Dec 2026 · 1.184531');

    body = withPrices('AFO', afoPrices.map((price, i) => (i === 3 ? 1.1855 : price)));
    await backgroundAndReturn(page);
    await expect(page.getByTestId('price-readout')).toHaveText('2 Dec 2026 · 1.1855');
    await expect(page.getByTestId('price-chart-selected')).toHaveCount(1);
  });

  test('a refresh clears the selection when its day loses its published price', async ({ page }) => {
    await page.goto('/fund/AFO');
    const positions = await pointPositions(page);
    await page.mouse.click(positions[2]!.x, positions[2]!.y);
    await expect(page.getByTestId('price-readout')).toHaveText('1 Dec 2026 · 1.189434');

    body = withPrices('AFO', afoGap);
    await backgroundAndReturn(page);
    await expect(page.getByTestId('price-readout-hint')).toHaveText(PRICE_READOUT_HINT);
    await expect(page.getByTestId('price-chart-selected')).toHaveCount(0);

    // Published again after a later refresh: still not selected.
    body = full;
    await backgroundAndReturn(page);
    await expect(page.getByTestId('price-chart-line')).toHaveAttribute('d', /^M[^ML]+(?: L[^ML]+){4}$/);
    await expect(page.getByTestId('price-readout-hint')).toHaveText(PRICE_READOUT_HINT);
  });
});
