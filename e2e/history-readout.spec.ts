/**
 * Reading a contract's history chart (the default Yield view) one close at a time, by touch and as one adjustable
 * element (answered from `src/data/market/fixtures/history.USDTRY.trimmed.json`, see `fixture.ts`).
 * React Native Web renders `adjustable` as `role="slider"` and the value as `aria-valuetext`; it has
 * no equivalent of VoiceOver's increment and decrement, so stepping itself is covered by
 * `src/lib/contract-history.test.ts` and checked on an iOS simulator (AGENTS.md).
 */

import type { Page } from '@playwright/test';

import { parseMarketHistory } from '../src/data/market/history.ts';
import { HISTORY_BASE_URL } from '../src/data/market/history-load.ts';
import {
  contractHistorySeries,
  HISTORY_READOUT_HINT,
  HISTORY_STEP_HINT,
  historyReadoutOf,
  historyAccessibilityLabel,
  YIELD_MEASURE,
} from '../src/lib/contract-history.ts';
import { DEFAULT_SEPARATORS, setNumberSeparators } from '../src/lib/separators.ts';
import { expect, HISTORY_BODY, marketOf, test } from './fixture.ts';

const history = parseMarketHistory(JSON.parse(HISTORY_BODY), 'USDTRY');

/** `symbol`'s closes with a published yield, in date order, as the chart's points carry them. */
function publishedOf(symbol: string): Array<{ date: string; price: number }> {
  return contractHistorySeries(history, symbol).points.flatMap((point) =>
    point.value === null ? [] : [{ date: point.date, price: point.value }],
  );
}

/** The read-out text for `symbol`'s published close at `index`. */
function readoutFor(symbol: string, index: number): string {
  const point = publishedOf(symbol)[index];
  if (point === undefined) throw new Error(`${symbol} has no published close ${index}`);
  return historyReadoutOf(point, YIELD_MEASURE).text;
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

test('shows the hint until a close is selected, then its session date and published annual yield', async ({ page }) => {
  await page.goto('/contract/USDTRY/USDTRYZ2026');
  await expect(page.getByTestId('history-readout-hint')).toHaveText(HISTORY_READOUT_HINT);
  await expect(page.getByTestId('history-readout')).toHaveCount(0);
  await expect(page.getByTestId('history-chart-guide')).toHaveCount(0);

  const positions = await pointPositions(page);
  expect(positions).toHaveLength(publishedOf('USDTRYZ2026').length);
  const svgBox = (await page.getByTestId('history-chart-svg').boundingBox())!;

  const last = positions.length - 1;
  await page.mouse.click(positions[last]!.x, positions[last]!.y);
  await expect(page.getByTestId('history-readout')).toHaveText('1 Dec 2026 · 35.44%');
  await expect(page.getByTestId('history-readout')).toHaveAttribute('aria-label', 'Annual yield on 1 Dec 2026: 35.44%');
  await expect(page.getByTestId('history-readout-hint')).toHaveCount(0);
  // The guide line and the larger dot sit on the selected close.
  expect(Number(await page.getByTestId('history-chart-guide').getAttribute('x1'))).toBeCloseTo(
    positions[last]!.x - svgBox.x,
    1,
  );
  await expect(page.getByTestId('history-chart-selected')).toHaveCount(1);
  expect(Number(await page.getByTestId('history-chart-selected').getAttribute('cy'))).toBeCloseTo(
    positions[last]!.y - svgBox.y,
    1,
  );

  // The lowest close, 13 Nov: the same value as the chart's lowest label.
  await page.mouse.click(positions[1]!.x, positions[1]!.y);
  await expect(page.getByTestId('history-readout')).toHaveText('13 Nov 2026 · 32.16%');
  await expect(page.getByTestId('history-chart-y-label').last()).toHaveText('32.16%');
});

test('the chart is one adjustable element: the summary as its label, the read-out as its value', async ({ page }) => {
  await page.goto('/contract/USDTRY/USDTRYZ2026');
  const chart = page.getByTestId('history-chart');
  await expect(chart).toHaveAttribute('role', 'slider');
  await expect(chart).toHaveAttribute('aria-label', historyAccessibilityLabel(contractHistorySeries(history, 'USDTRYZ2026'), YIELD_MEASURE));
  // Nothing selected: no value.
  await expect(chart).not.toHaveAttribute('aria-valuetext', /.*/);
  // The screen's only adjustable element; "History" stays the section heading.
  await expect(page.getByRole('slider')).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'History', exact: true })).toBeVisible();

  const positions = await pointPositions(page);
  await page.mouse.click(positions[0]!.x, positions[0]!.y);
  await expect(chart).toHaveAttribute('aria-valuetext', 'Annual yield on 12 Nov 2026: 34.12%');
  // The read-out is plain text, not a button.
  await expect(page.getByTestId('history-readout')).not.toHaveAttribute('role', 'button');

  // Tapping the selected close again clears the value too.
  await page.mouse.click(positions[0]!.x, positions[0]!.y);
  await expect(chart).not.toHaveAttribute('aria-valuetext', /.*/);
  expect(HISTORY_STEP_HINT).toBe('Swipe up or down to read each close');
});

test('a touch at or beyond the plot\'s edges selects the first or last close', async ({ page }) => {
  await page.goto('/contract/USDTRY/USDTRYZ2026');
  const positions = await pointPositions(page);
  const box = (await page.getByTestId('history-chart-svg').boundingBox())!;
  const y = box.y + box.height / 2;

  // Over the yield labels, left of the first close.
  await page.mouse.click(box.x + 4, y);
  await expect(page.getByTestId('history-readout')).toHaveText(readoutFor('USDTRYZ2026', 0));

  // In the right padding, past the last close.
  await page.mouse.click(box.x + box.width - 2, y);
  await expect(page.getByTestId('history-readout')).toHaveText(readoutFor('USDTRYZ2026', positions.length - 1));
});

test('tapping the selected close again clears the selection', async ({ page }) => {
  await page.goto('/contract/USDTRY/USDTRYZ2026');
  const positions = await pointPositions(page);
  await page.mouse.click(positions[2]!.x, positions[2]!.y);
  await expect(page.getByTestId('history-readout')).toHaveText(readoutFor('USDTRYZ2026', 2));

  await page.mouse.click(positions[2]!.x, positions[2]!.y);
  await expect(page.getByTestId('history-readout-hint')).toHaveText(HISTORY_READOUT_HINT);
  await expect(page.getByTestId('history-chart-guide')).toHaveCount(0);
  await expect(page.getByTestId('history-chart-selected')).toHaveCount(0);
});

test('a drag from left to right scrubs along the line and ends on the last close', async ({ page }) => {
  await page.goto('/contract/USDTRY/USDTRYZ2026');
  const positions = await pointPositions(page);
  const first = positions[0]!;
  const y = first.y;

  await page.mouse.move(first.x, y);
  await page.mouse.down();
  // Pressing alone selects nothing yet: it may turn into a vertical scroll.
  await expect(page.getByTestId('history-readout-hint')).toHaveText(HISTORY_READOUT_HINT);

  await page.mouse.move(positions[1]!.x, y, { steps: 5 });
  await expect(page.getByTestId('history-readout')).toHaveText(readoutFor('USDTRYZ2026', 1));
  await page.mouse.move(positions[3]!.x, y, { steps: 10 });
  await expect(page.getByTestId('history-readout')).toHaveText(readoutFor('USDTRYZ2026', 3));

  // Past the end of the chart: still the last close.
  await page.mouse.move(positions[positions.length - 1]!.x + 40, y, { steps: 10 });
  await page.mouse.up();
  await expect(page.getByTestId('history-readout')).toHaveText(readoutFor('USDTRYZ2026', positions.length - 1));
});

test('a mostly vertical drag on the chart leaves the selection as it was', async ({ page }) => {
  await page.goto('/contract/USDTRY/USDTRYZ2026');
  const positions = await pointPositions(page);
  const box = (await page.getByTestId('history-chart-svg').boundingBox())!;
  await page.mouse.click(positions[1]!.x, positions[1]!.y);
  await expect(page.getByTestId('history-readout')).toHaveText(readoutFor('USDTRYZ2026', 1));

  // Starts over another close and moves mostly down, with a little sideways drift.
  const x = positions[3]!.x;
  await page.mouse.move(x, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(x + 15, box.y + box.height - 10, { steps: 10 });
  await page.mouse.up();
  await expect(page.getByTestId('history-readout')).toHaveText(readoutFor('USDTRYZ2026', 1));
});

test('a close without a published yield is never selected: a tap or scrub there picks a published neighbour', async ({
  page,
}) => {
  // USDTRYK2027 has no published yield on 17 Nov: five drawn closes, in two segments.
  await page.goto('/contract/USDTRY/USDTRYK2027');
  const positions = await pointPositions(page);
  expect(positions).toHaveLength(5);
  const box = (await page.getByTestId('history-chart-svg').boundingBox())!;
  const y = box.y + box.height / 2;

  // Exactly over the missing close, halfway between its neighbours: the earlier one.
  const gapX = (positions[2]!.x + positions[3]!.x) / 2;
  await page.mouse.click(gapX, y);
  await expect(page.getByTestId('history-readout')).toHaveText('16 Nov 2026 · 32.50%');
  // A little right of it: the later one.
  await page.mouse.click(gapX + 4, y);
  await expect(page.getByTestId('history-readout')).toHaveText('18 Nov 2026 · 32.68%');

  // Scrubbing across the whole chart never reads the missing close.
  const seen = new Set<string>();
  await page.mouse.click(positions[0]!.x, positions[0]!.y);
  await page.mouse.move(positions[0]!.x, positions[0]!.y);
  await page.mouse.down();
  for (let x = positions[0]!.x + 10; x <= positions[4]!.x; x += 6) {
    await page.mouse.move(x, positions[0]!.y);
    seen.add((await page.getByTestId('history-readout').textContent()) ?? '');
  }
  await page.mouse.up();
  expect([...seen].some((text) => text.includes('17 Nov 2026'))).toBe(false);
  expect(seen).toContain('16 Nov 2026 · 32.50%');
  expect(seen).toContain('18 Nov 2026 · 32.68%');
});

test('the read-out line keeps its height, so the chart and the rows below never move', async ({ page }) => {
  await page.goto('/contract/USDTRY/USDTRYZ2026');
  const positions = await pointPositions(page);
  const chartBefore = await page.getByTestId('history-chart-svg').boundingBox();
  const rowBefore = await page.getByTestId('detail-row-last').boundingBox();

  await page.mouse.click(positions[2]!.x, positions[2]!.y);
  await expect(page.getByTestId('history-readout')).toBeVisible();
  expect(await page.getByTestId('history-chart-svg').boundingBox()).toEqual(chartBefore);
  expect(await page.getByTestId('detail-row-last').boundingBox()).toEqual(rowBefore);

  await page.mouse.click(positions[2]!.x, positions[2]!.y);
  await expect(page.getByTestId('history-readout-hint')).toBeVisible();
  expect(await page.getByTestId('history-chart-svg').boundingBox()).toEqual(chartBefore);
});

test('opening another contract starts with nothing selected', async ({ page }) => {
  // Two USD/TRY contracts with a chart in the fixture's archive, opened from the board.
  const symbols = marketOf('USDTRY').contracts.map((contract) => contract.symbol);
  const rowOf = (symbol: string) => page.getByTestId('contract-row').nth(symbols.indexOf(symbol));

  await page.goto('/');
  await rowOf('USDTRYZ2026').click();
  await expect(page).toHaveURL(/\/contract\/USDTRY\/USDTRYZ2026$/);
  const positions = await pointPositions(page);
  await page.mouse.click(positions[0]!.x, positions[0]!.y);
  await expect(page.getByTestId('history-readout')).toHaveText(readoutFor('USDTRYZ2026', 0));

  await page.goBack();
  await rowOf('USDTRYK2027').click();
  await expect(page).toHaveURL(/\/contract\/USDTRY\/USDTRYK2027$/);
  await expect(page.getByTestId('history-chart-line')).toHaveAttribute('d', /^M/);
  await expect(page.getByTestId('history-readout-hint')).toHaveText(HISTORY_READOUT_HINT);
  await expect(page.getByTestId('history-chart-selected')).toHaveCount(0);
  await expect(page.getByTestId('history-chart')).not.toHaveAttribute('aria-valuetext', /.*/);

  // And back on the first contract, it starts over too.
  await page.goBack();
  await rowOf('USDTRYZ2026').click();
  await expect(page).toHaveURL(/\/contract\/USDTRY\/USDTRYZ2026$/);
  await expect(page.getByTestId('history-chart-line')).toHaveAttribute('d', /^M/);
  await expect(page.getByTestId('history-readout-hint')).toHaveText(HISTORY_READOUT_HINT);
});

test('a contract with fewer than two published yields has no read-out line', async ({ page }) => {
  await page.goto('/contract/USDTRY/USDTRYH2028');
  await expect(page.getByTestId('history-not-enough')).toBeVisible();
  await expect(page.getByTestId('history-readout-hint')).toHaveCount(0);
  await expect(page.getByRole('slider')).toHaveCount(0);
});

test.describe('when the archive arrives after the saved copy', () => {
  type RawHistory = { days: Array<{ date: string; market: { contracts: Array<{ symbol: string; annualized_yield_percent: number | null }> } }> };

  /** The fixture with USDTRYZ2026's yield on `date` replaced. */
  function withYield(date: string, value: number | null): string {
    const raw = JSON.parse(HISTORY_BODY) as RawHistory;
    for (const day of raw.days) {
      if (day.date !== date) continue;
      for (const contract of day.market.contracts) {
        if (contract.symbol === 'USDTRYZ2026') contract.annualized_yield_percent = value;
      }
    }
    return JSON.stringify(raw);
  }

  /**
   * Loads the screen once (saving the archive), then reloads it with the refresh held back, selects
   * 18 Nov on the saved copy, and lets the refresh answer `body`.
   */
  async function selectThenRefresh(page: Page, body: string) {
    await page.goto('/contract/USDTRY/USDTRYZ2026');
    await expect(page.getByTestId('history-chart-line')).toHaveAttribute('d', /^M/);
    // Give the archive's cache write a moment, so the reload opens on the saved copy.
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
    const positions = await pointPositions(page);
    await page.mouse.click(positions[4]!.x, positions[4]!.y);
    await expect(page.getByTestId('history-readout')).toHaveText('18 Nov 2026 · 34.87%');
    release();
  }

  test('a refresh keeps the selected close while it still has a published yield, with its new yield', async ({ page }) => {
    await selectThenRefresh(page, withYield('2026-11-18', 34.5));
    await expect(page.getByTestId('history-readout')).toHaveText('18 Nov 2026 · 34.50%');
    await expect(page.getByTestId('history-chart-selected')).toHaveCount(1);
  });

  test('a refresh clears the selection when its close loses its published yield', async ({ page }) => {
    await selectThenRefresh(page, withYield('2026-11-18', null));
    await expect(page.getByTestId('history-chart-line')).toHaveAttribute('d', /^M[^M]+M/);
    await expect(page.getByTestId('history-readout-hint')).toHaveText(HISTORY_READOUT_HINT);
    await expect(page.getByTestId('history-chart-selected')).toHaveCount(0);
  });
});

test.describe('in Turkish', () => {
  test.use({ locale: 'tr-TR' });

  test('the read-out uses the device’s separators', async ({ page }) => {
    setNumberSeparators({ decimal: ',', grouping: '.' });
    let expected: string;
    try {
      expected = readoutFor('USDTRYZ2026', 5);
    } finally {
      setNumberSeparators(DEFAULT_SEPARATORS);
    }
    expect(expected).toBe('1 Dec 2026 · 35,44%');
    await page.goto('/contract/USDTRY/USDTRYZ2026');
    const positions = await pointPositions(page);
    await page.mouse.click(positions[5]!.x, positions[5]!.y);
    await expect(page.getByTestId('history-readout')).toHaveText(expected);
    await expect(page.getByTestId('history-chart')).toHaveAttribute('aria-valuetext', 'Annual yield on 1 Dec 2026: 35,44%');
  });
});
