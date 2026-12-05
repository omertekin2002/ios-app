import { readFileSync } from 'node:fs';
import path from 'node:path';

import type { Page } from '@playwright/test';

import { FUNDS_URL } from '../src/data/funds/fetch.ts';
import type { Fund } from '../src/data/funds/schema.ts';
import { formatTimestamp } from '../src/lib/format.ts';
import { findFund, FUND_NO_LONGER_LISTED, fundDetailHeader, fundDetailRows } from '../src/lib/fund-detail.ts';
import { fundRowsOf } from '../src/lib/funds.ts';
import { NOT_ENOUGH_PRICES, priceChartAccessibilityLabel } from '../src/lib/price-chart.ts';
import { expect, fundsFixture, test } from './fixture.ts';

function fundOf(code: string): Fund {
  const fund = findFund(fundsFixture, code);
  if (fund === null) throw new Error(`The fixture has no fund ${code}`);
  return fund;
}

/** The detail screen shows `fund`'s header and every row, with each value and VoiceOver label. */
async function expectDetail(page: Page, fund: Fund) {
  const header = fundDetailHeader(fund);
  await expect(page.getByTestId('fund-detail-name')).toHaveText(header.name);
  await expect(page.getByTestId('fund-detail-umbrella')).toHaveText(header.umbrella);
  await expect(page.getByTestId('fund-detail-risk')).toHaveText(header.risk);
  await expect(page.getByTestId('fund-detail-header')).toHaveAttribute('aria-label', header.accessibilityLabel);
  for (const row of fundDetailRows(fund)) {
    await expect(page.getByTestId(`detail-value-${row.key}`)).toHaveText(row.value);
    await expect(page.getByTestId(`detail-row-${row.key}`)).toHaveAttribute('aria-label', row.accessibilityLabel);
  }
  await expect(page.getByTestId('fund-detail-caption')).toHaveText(
    `Data from fund-returns (TEFAS), fetched ${formatTimestamp(fundsFixture.fetchedAt)}.`,
  );
}

/** The fund list's scrollable element's scrollTop. */
function listScrollTop(page: Page): Promise<number> {
  return page.getByTestId('fund-row').first().evaluate((row) => {
    for (let node = row.parentElement; node !== null; node = node.parentElement) {
      const { overflowY } = getComputedStyle(node);
      if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight) return node.scrollTop;
    }
    return -1;
  });
}

test('a fund row is a button that opens the fund with every published value, sharing the list\'s download', async ({
  page,
  feed,
}) => {
  await page.goto('/funds');
  const rows = fundRowsOf(fundsFixture);
  await expect(page.getByTestId('fund-row')).toHaveCount(rows.length);
  await expect(page.getByTestId('fund-row').first()).toHaveAttribute('role', 'button');
  expect(feed.fundsRequests).toBe(1);

  await page.getByTestId('fund-row').filter({ hasText: 'AAL' }).click();
  await expect(page).toHaveURL(/\/fund\/AAL$/);
  // The title is the fund code.
  await expect(page.getByRole('heading', { name: 'AAL', exact: true })).toBeVisible();
  await expectDetail(page, fundOf('AAL'));
  await expect(page.getByTestId('detail-value-return-1y')).toHaveText('39.11%');
  await expect(page.getByTestId('detail-value-size')).toHaveText('1,097,694,261.28 TRY');
  await expect(page.getByTestId('detail-value-latest-price')).toHaveText('3.803447 on 2026-12-03');
  await expect(page.getByTestId('detail-row-return-1y')).toHaveAttribute('aria-label', '1-year return: 39.11%');
  // The detail screen reads the list's snapshot: nothing is downloaded again.
  expect(feed.fundsRequests).toBe(1);

  await page.goBack();
  await expect(page).toHaveURL(/\/funds$/);
  await expect(page.getByTestId('fund-row')).toHaveCount(rows.length);
  expect(feed.fundsRequests).toBe(1);
});

test('missing values show — and are spoken as not available', async ({ page }) => {
  // BPV publishes only a 1-month return; AES's last price is null.
  await page.goto('/fund/BPV');
  await expectDetail(page, fundOf('BPV'));
  await expect(page.getByTestId('detail-value-return-5y')).toHaveText('—');
  await expect(page.getByTestId('detail-row-return-5y')).toHaveAttribute('aria-label', '5-year return: not available');

  await page.goto('/fund/AES');
  await expectDetail(page, fundOf('AES'));
  await expect(page.getByTestId('detail-value-latest-price')).toHaveText('—');
  await expect(page.getByTestId('detail-row-latest-price')).toHaveAttribute('aria-label', 'Latest price: not available');

  // AJK has no published risk.
  await page.goto('/fund/AJK');
  await expect(page.getByTestId('fund-detail-risk')).toHaveText('—');
});

test('back keeps the list\'s query, horizon and filters', async ({ page }) => {
  await page.goto('/funds');
  await page.getByTestId('funds-search').fill('portföy');
  await page.getByTestId('horizon-tab-3m').click();
  await page.getByTestId('risk-chip-6').click();
  await page.getByTestId('risk-chip-7').click();
  const expected = fundRowsOf(fundsFixture, '3m', 'portföy', { umbrella: null, risks: [6, 7] });
  expect(expected.length).toBeGreaterThan(1);
  await expect(page.getByTestId('fund-code')).toHaveText(expected.map((row) => row.code));

  const second = expected[1];
  if (second === undefined) throw new Error('expected a second row');
  await page.getByTestId('fund-row').nth(1).click();
  await expect(page).toHaveURL(new RegExp(`/fund/${second.code}$`));
  await expectDetail(page, fundOf(second.code));

  await page.goBack();
  await expect(page.getByTestId('funds-search')).toHaveValue('portföy');
  await expect(page.getByTestId('horizon-tab-3m')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('risk-chip-6')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('risk-chip-7')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('fund-code')).toHaveText(expected.map((row) => row.code));
});

test.describe('on a short screen', () => {
  test.use({ viewport: { width: 390, height: 480 } });

  test('back keeps the list\'s scroll position', async ({ page }) => {
    await page.goto('/funds');
    await expect(page.getByTestId('fund-row')).toHaveCount(fundsFixture.funds.length);
    const last = page.getByTestId('fund-row').last();
    await last.scrollIntoViewIfNeeded();
    const scrolled = await listScrollTop(page);
    expect(scrolled).toBeGreaterThan(0);

    await last.click();
    await expect(page.getByTestId('fund-detail')).toBeVisible();
    await page.goBack();
    await expect(last).toBeVisible();
    expect(await listScrollTop(page)).toBe(scrolled);
  });
});

test('a link to a fund the file does not list says so and leads back to the Funds tab', async ({ page, feed }) => {
  await page.goto('/fund/NOPE');
  await expect(page.getByTestId('fund-not-listed')).toContainText(FUND_NO_LONGER_LISTED);
  expect(feed.fundsRequests).toBe(1);

  await page.getByTestId('fund-back').click();
  await expect(page).toHaveURL(/\/funds$/);
  await expect(page.getByTestId('fund-row')).toHaveCount(fundsFixture.funds.length);
  // The tab shows the snapshot the link already loaded.
  expect(feed.fundsRequests).toBe(1);
});

/** The price chart's line (an SVG path). */
function chartPath(page: Page) {
  return page.getByTestId('price-chart-line');
}

test('a fund shows its published price history as a labelled chart between the header and the rows', async ({ page }) => {
  await page.goto('/fund/AAL');
  const fund = fundOf('AAL');
  const chart = page.getByTestId('price-chart');
  // Adjustable for VoiceOver, which React Native Web renders as a slider.
  await expect(chart).toHaveAttribute('role', 'slider');
  await expect(chart).toHaveAttribute('aria-label', priceChartAccessibilityLabel(fund.priceHistory));
  await expect(chart).toHaveAttribute(
    'aria-label',
    'Price history, 5 trading days from 27 Nov 2026 to 3 Dec 2026: lowest 3.784365 on 27 Nov 2026, highest 3.803447 on 3 Dec 2026.',
  );
  // One continuous line through all 5 prices.
  await expect(chartPath(page)).toHaveAttribute('d', /^M[^ML]+(?: L[^ML]+){4}$/);
  await expect(page.getByTestId('price-chart-y-label')).toHaveText(['3.803447', '3.784365']);
  await expect(page.getByTestId('price-chart-x-label')).toHaveText(['27 Nov 2026', '3 Dec 2026']);
  await expect(page.getByTestId('price-chart-empty')).toHaveCount(0);

  // Between the header and the first row.
  const header = await page.getByTestId('fund-detail-header').boundingBox();
  const box = await chart.boundingBox();
  const firstRow = await page.getByTestId('detail-row-return-1m').boundingBox();
  if (header === null || box === null || firstRow === null) throw new Error('expected the header, chart and rows on screen');
  expect(box.y).toBeGreaterThanOrEqual(header.y + header.height - 1);
  expect(firstRow.y).toBeGreaterThanOrEqual(box.y + box.height - 1);
  await expectDetail(page, fund);
});

test('a missing last price is left out of the chart, never drawn as 0', async ({ page }) => {
  // AES's last price is null in the fixture.
  await page.goto('/fund/AES');
  const fund = fundOf('AES');
  await expect(page.getByTestId('price-chart')).toHaveAttribute('aria-label', priceChartAccessibilityLabel(fund.priceHistory));
  await expect(chartPath(page)).toHaveAttribute('d', /^M[^ML]+(?: L[^ML]+){3}$/);
  await expect(page.getByTestId('price-chart-y-label')).toHaveText(['0.205584', '0.200535']);
  await expect(page.getByTestId('price-chart-x-label')).toHaveText(['27 Nov 2026', '2 Dec 2026']);
  await expectDetail(page, fund);
});

test.describe('with gaps and malformed price lists in the file', () => {
  const raw = JSON.parse(
    readFileSync(path.join(__dirname, '..', 'src', 'data', 'funds', 'fixtures', 'funds.trimmed.json'), 'utf8'),
  );
  const byCode = (code: string) => raw.funds.find((fund: { code: string }) => fund.code === code);
  // AFO misses its middle price; BAG's prices are one shorter than priceDates; BPV has one price.
  byCode('AFO').prices[2] = null;
  byCode('BAG').prices = byCode('BAG').prices.slice(1);
  byCode('BPV').prices = [null, null, null, 1.07753, null];
  const body = JSON.stringify(raw);

  test.beforeEach(async ({ page, feed }) => {
    void feed;
    // Registered after the shared fixture's route, so it answers FUNDS_URL first.
    await page.route(FUNDS_URL, (route) => route.fulfill({ status: 200, contentType: 'application/json', body }));
  });

  test('a missing price inside the range breaks the line', async ({ page }) => {
    await page.goto('/fund/AFO');
    // Two segments: 2 points, a gap, then 2 points.
    await expect(chartPath(page)).toHaveAttribute('d', /^M[^ML]+ L[^ML]+ M[^ML]+ L[^ML]+$/);
    await expect(page.getByTestId('price-chart')).toHaveAttribute(
      'aria-label',
      'Price history, 4 published prices over 5 trading days from 27 Nov 2026 to 3 Dec 2026: lowest 1.173972 on 27 Nov 2026, highest 1.189679 on 30 Nov 2026.',
    );
  });

  test('mismatched lists or a single price show the not-enough-prices text and the rest of the screen', async ({ page }) => {
    for (const code of ['BAG', 'BPV']) {
      await page.goto(`/fund/${code}`);
      await expect(page.getByTestId('price-chart-empty')).toHaveText(NOT_ENOUGH_PRICES);
      await expect(page.getByTestId('price-chart-line')).toHaveCount(0);
      // Nothing to step through: still one static image for VoiceOver.
      await expect(page.getByTestId('price-chart')).toHaveAttribute('role', 'img');
      await expect(page.getByTestId('price-chart')).not.toHaveAttribute('aria-valuetext', /.*/);
      await expect(page.getByTestId('fund-detail-name')).toHaveText(fundOf(code).name);
      const size = fundDetailRows(fundOf(code)).find((row) => row.key === 'size');
      await expect(page.getByTestId('detail-value-size')).toHaveText(size?.value ?? '');
      // Neither file gives a dated last price.
      await expect(page.getByTestId('detail-value-latest-price')).toHaveText('—');
    }
  });
});
