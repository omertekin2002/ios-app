import type { Page } from '@playwright/test';

import type { Fund } from '../src/data/funds/schema.ts';
import { formatTimestamp } from '../src/lib/format.ts';
import { findFund, FUND_NO_LONGER_LISTED, fundDetailHeader, fundDetailRows } from '../src/lib/fund-detail.ts';
import { fundRowsOf } from '../src/lib/funds.ts';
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
