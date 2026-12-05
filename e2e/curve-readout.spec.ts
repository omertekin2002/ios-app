import { readFileSync } from 'node:fs';
import path from 'node:path';

import type { Page } from '@playwright/test';

import { MARKET_URL } from '../src/data/market/fetch.ts';
import { CURVE_READOUT_HINT, curvePointsOf, curveReadoutOf } from '../src/lib/curve.ts';
import { formatPercent } from '../src/lib/format.ts';
import { expect, marketOf, test } from './fixture.ts';

/** The page position of every drawn curve point, in the curve's order. */
async function pointPositions(page: Page): Promise<Array<{ x: number; y: number }>> {
  const svg = page.getByTestId('yield-curve-svg');
  await expect(page.getByTestId('yield-curve-point').first()).toBeAttached();
  const box = await svg.boundingBox();
  if (box === null) throw new Error('The curve is not on screen');
  const points = page.getByTestId('yield-curve-point');
  const count = await points.count();
  const positions: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < count; i += 1) {
    const cx = Number(await points.nth(i).getAttribute('cx'));
    const cy = Number(await points.nth(i).getAttribute('cy'));
    positions.push({ x: box.x + cx, y: box.y + cy });
  }
  return positions;
}

/** The read-out text and label for `key`'s curve point at `index` (in the curve's order). */
function readoutFor(key: string, index: number) {
  const market = marketOf(key);
  const point = curvePointsOf(market)[index];
  if (point === undefined) throw new Error(`${key} has no curve point ${index}`);
  return { point, ...curveReadoutOf(market, point) };
}

test('shows the hint until a contract is selected, then the first and last contract as published', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByTestId('curve-readout-hint')).toHaveText(CURVE_READOUT_HINT);
  await expect(page.getByTestId('curve-readout')).toHaveCount(0);

  const positions = await pointPositions(page);
  const usd = marketOf('USDTRY');
  expect(positions).toHaveLength(curvePointsOf(usd).length);

  const first = readoutFor('USDTRY', 0);
  await page.mouse.click(positions[0]!.x, positions[0]!.y);
  await expect(page.getByTestId('curve-readout')).toHaveText(first.text);
  await expect(page.getByTestId('curve-readout')).toHaveAttribute('aria-label', first.accessibilityLabel);
  await expect(page.getByTestId('curve-readout-hint')).toHaveCount(0);
  const firstCx = await page.getByTestId('yield-curve-point').first().getAttribute('cx');
  await expect(page.getByTestId('yield-curve-guide')).toHaveAttribute('x1', firstCx!);
  await expect(page.getByTestId('yield-curve-selected')).toHaveCount(1);
  // The same yield the row shows.
  const firstContract = usd.contracts.find((contract) => contract.symbol === first.point.symbol)!;
  expect(first.text).toContain(formatPercent(firstContract.annualizedYieldPercent));

  const lastIndex = positions.length - 1;
  const last = readoutFor('USDTRY', lastIndex);
  await page.mouse.click(positions[lastIndex]!.x, positions[lastIndex]!.y);
  await expect(page.getByTestId('curve-readout')).toHaveText(last.text);

  // The chart keeps its one-sentence label, and the read-out stays a separate button.
  await expect(page.getByTestId('yield-curve')).toHaveAttribute('aria-label', /implied annual yield curve/);
  await expect(page.getByTestId('curve-readout')).toHaveAttribute('role', 'button');
});

test('a touch outside the plot selects the first or last contract', async ({ page }) => {
  await page.goto('/');
  const positions = await pointPositions(page);
  const box = (await page.getByTestId('yield-curve-svg').boundingBox())!;
  const y = box.y + box.height / 2;

  // Over the y-axis labels, left of the first point.
  await page.mouse.click(box.x + 4, y);
  await expect(page.getByTestId('curve-readout')).toHaveText(readoutFor('USDTRY', 0).text);

  // In the right padding, past the last point.
  await page.mouse.click(box.x + box.width - 2, y);
  await expect(page.getByTestId('curve-readout')).toHaveText(readoutFor('USDTRY', positions.length - 1).text);
});

test('a drag from left to right scrubs along the curve and ends on the last contract', async ({ page }) => {
  await page.goto('/');
  const positions = await pointPositions(page);
  const first = positions[0]!;
  const last = positions[positions.length - 1]!;

  await page.mouse.move(first.x, first.y);
  await page.mouse.down();
  // Pressing alone selects nothing yet: it may turn into a vertical scroll.
  await expect(page.getByTestId('curve-readout-hint')).toHaveText(CURVE_READOUT_HINT);

  // A short horizontal move starts the scrub at the finger.
  await page.mouse.move(positions[1]!.x, first.y, { steps: 5 });
  await expect(page.getByTestId('curve-readout')).toHaveText(readoutFor('USDTRY', 1).text);

  // Part way: the selection follows the finger.
  const middleIndex = Math.floor(positions.length / 2);
  await page.mouse.move(positions[middleIndex]!.x, first.y, { steps: 10 });
  await expect(page.getByTestId('curve-readout')).toHaveText(readoutFor('USDTRY', middleIndex).text);

  // Past the end of the chart: still the last contract.
  await page.mouse.move(last.x + 40, first.y, { steps: 10 });
  await page.mouse.up();
  await expect(page.getByTestId('curve-readout')).toHaveText(readoutFor('USDTRY', positions.length - 1).text);
});

test('a mostly vertical drag on the chart leaves the selection as it was', async ({ page }) => {
  await page.goto('/');
  const positions = await pointPositions(page);
  const box = (await page.getByTestId('yield-curve-svg').boundingBox())!;
  await page.mouse.click(positions[2]!.x, positions[2]!.y);
  await expect(page.getByTestId('curve-readout')).toHaveText(readoutFor('USDTRY', 2).text);

  // Starts over another contract and moves mostly down, with a little sideways drift.
  const x = positions[8]!.x;
  await page.mouse.move(x, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(x + 15, box.y + box.height - 10, { steps: 10 });
  await page.mouse.up();
  await expect(page.getByTestId('curve-readout')).toHaveText(readoutFor('USDTRY', 2).text);
});

test('tapping the selected contract again clears the selection', async ({ page }) => {
  await page.goto('/');
  const positions = await pointPositions(page);
  const third = positions[2]!;

  await page.mouse.click(third.x, third.y);
  await expect(page.getByTestId('curve-readout')).toHaveText(readoutFor('USDTRY', 2).text);

  await page.mouse.click(third.x, third.y);
  await expect(page.getByTestId('curve-readout-hint')).toHaveText(CURVE_READOUT_HINT);
  await expect(page.getByTestId('yield-curve-guide')).toHaveCount(0);
  await expect(page.getByTestId('yield-curve-selected')).toHaveCount(0);
});

test('the read-out does not move the chart', async ({ page }) => {
  await page.goto('/');
  const before = await page.getByTestId('yield-curve-svg').boundingBox();
  const positions = await pointPositions(page);
  await page.mouse.click(positions[1]!.x, positions[1]!.y);
  await expect(page.getByTestId('curve-readout')).toBeVisible();
  expect(await page.getByTestId('yield-curve-svg').boundingBox()).toEqual(before);
});

test('tapping the read-out opens that contract', async ({ page }) => {
  await page.goto('/');
  const positions = await pointPositions(page);
  const index = 3;
  const { point } = readoutFor('USDTRY', index);

  await page.mouse.click(positions[index]!.x, positions[index]!.y);
  await page.getByTestId('curve-readout').click();

  await expect(page).toHaveURL(new RegExp(`/contract/USDTRY/${point.symbol}$`));
  await expect(page.getByTestId('detail-value-annual-yield')).toHaveText(formatPercent(point.yieldPercent));
});

test('switching market resets the read-out to the hint', async ({ page }) => {
  await page.goto('/');
  let positions = await pointPositions(page);
  await page.mouse.click(positions[0]!.x, positions[0]!.y);
  await expect(page.getByTestId('curve-readout')).toHaveText(readoutFor('USDTRY', 0).text);

  await page.getByTestId('market-tab-EURTRY').click();
  await expect(page.getByTestId('market-tab-EURTRY')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('curve-readout-hint')).toHaveText(CURVE_READOUT_HINT);
  await expect(page.getByTestId('yield-curve-selected')).toHaveCount(0);

  positions = await pointPositions(page);
  await page.mouse.click(positions[1]!.x, positions[1]!.y);
  await expect(page.getByTestId('curve-readout')).toHaveText(readoutFor('EURTRY', 1).text);

  // Back to USD/TRY: nothing selected, not the earlier USD/TRY contract.
  await page.getByTestId('market-tab-USDTRY').click();
  await expect(page.getByTestId('market-tab-USDTRY')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('curve-readout-hint')).toHaveText(CURVE_READOUT_HINT);
});

/** Hides then shows the page, which React Native Web's AppState reports as background, then active. */
async function backgroundAndReturn(page: Page) {
  for (const state of ['hidden', 'visible']) {
    await page.evaluate((visibility) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
      document.dispatchEvent(new Event('visibilitychange'));
    }, state);
  }
}

test.describe('a refresh', () => {
  type RawContract = { symbol: string; annualized_yield_percent: number | null };
  type RawMarket = { contracts: RawContract[] };
  const raw = JSON.parse(
    readFileSync(path.join(__dirname, '..', 'src', 'data', 'market', 'fixtures', 'market.v4.json'), 'utf8'),
  ) as { markets: Record<string, RawMarket> };
  const full = JSON.stringify(raw);
  const usd = raw.markets.USDTRY as RawMarket;
  const second = usd.contracts[1] as RawContract;
  /** The same file with `edit` applied to USD/TRY's second contract (or that contract dropped). */
  function withSecond(edit: ((contract: RawContract) => RawContract) | 'dropped'): string {
    const contracts =
      edit === 'dropped'
        ? usd.contracts.filter((contract) => contract !== second)
        : usd.contracts.map((contract) => (contract === second ? edit(contract) : contract));
    return JSON.stringify({ ...raw, markets: { ...raw.markets, USDTRY: { ...usd, contracts } } });
  }
  let body = full;

  test.beforeEach(async ({ page, feed }) => {
    void feed;
    body = full;
    // Registered after the shared fixture's route, so it answers MARKET_URL first.
    await page.route(MARKET_URL, (route) => route.fulfill({ status: 200, contentType: 'application/json', body }));
  });

  test('keeps the selected contract while it is still on the curve, with its new published yield', async ({
    page,
  }) => {
    await page.goto('/');
    const positions = await pointPositions(page);
    await page.mouse.click(positions[1]!.x, positions[1]!.y);
    await expect(page.getByTestId('curve-readout')).toHaveText(readoutFor('USDTRY', 1).text);

    body = withSecond((contract) => ({ ...contract, annualized_yield_percent: 36.5 }));
    await backgroundAndReturn(page);
    await expect(page.getByTestId('curve-readout')).toHaveText(`${second.symbol} · 36.50% · 59 days`);
    await expect(page.getByTestId('yield-curve-selected')).toHaveCount(1);
  });

  test('clears the selection when its contract leaves the curve', async ({ page }) => {
    await page.goto('/');
    const positions = await pointPositions(page);
    await page.mouse.click(positions[1]!.x, positions[1]!.y);
    await expect(page.getByTestId('curve-readout')).toHaveText(readoutFor('USDTRY', 1).text);

    body = withSecond((contract) => ({ ...contract, annualized_yield_percent: null }));
    await backgroundAndReturn(page);
    await expect(page.getByTestId('curve-readout-hint')).toHaveText(CURVE_READOUT_HINT);
    await expect(page.getByTestId('yield-curve-point')).toHaveCount(positions.length - 1);

    // Back on the curve after a later refresh: still not selected.
    body = full;
    await backgroundAndReturn(page);
    await expect(page.getByTestId('yield-curve-point')).toHaveCount(positions.length);
    await expect(page.getByTestId('curve-readout-hint')).toHaveText(CURVE_READOUT_HINT);
  });

  test('clears the selection when its contract is dropped from the file', async ({ page }) => {
    await page.goto('/');
    const positions = await pointPositions(page);
    await page.mouse.click(positions[1]!.x, positions[1]!.y);
    await expect(page.getByTestId('curve-readout')).toHaveText(readoutFor('USDTRY', 1).text);

    body = withSecond('dropped');
    await backgroundAndReturn(page);
    await expect(page.getByTestId('yield-curve-point')).toHaveCount(positions.length - 1);
    await expect(page.getByTestId('curve-readout-hint')).toHaveText(CURVE_READOUT_HINT);
  });
});
