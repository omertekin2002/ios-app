import { fundCountText, fundRowsOf, horizonTabsOf, noMatchText, RETURN_HORIZONS } from '../src/lib/funds.ts';
import { expect, fundsFixture, test } from './fixture.ts';
import type { Page } from '@playwright/test';

const ALL = fundsFixture.funds.length;

/** The list shows exactly `rows`, in order, with each row's value, label and VoiceOver label. */
async function expectRows(page: Page, rows: ReturnType<typeof fundRowsOf>) {
  await expect(page.getByTestId('fund-code')).toHaveText(rows.map((row) => row.code));
  await expect(page.getByTestId('fund-return')).toHaveText(rows.map((row) => row.returnText));
  await expect(page.getByTestId('fund-horizon')).toHaveText(rows.map((row) => row.horizonLabel));
  for (const [index, row] of rows.entries()) {
    await expect(page.getByTestId('fund-row').nth(index)).toHaveAttribute('aria-label', row.accessibilityLabel);
  }
}

test('the search field narrows the list by code or name, and clearing it shows every fund', async ({ page }) => {
  await page.goto('/funds');
  await expectRows(page, fundRowsOf(fundsFixture));
  await expect(page.getByTestId('funds-count')).toHaveCount(0);

  const search = page.getByTestId('funds-search');
  await expect(search).toHaveAttribute('aria-label', 'Search funds by code or name');

  // Turkish casing and every word: "deniz hisse" finds DENİZ PORTFÖY … HİSSE SENEDİ …
  await search.fill('deniz hisse');
  const deniz = fundRowsOf(fundsFixture, '1y', 'deniz hisse');
  expect(deniz.map((row) => row.code)).toEqual(['DHV']);
  await expectRows(page, deniz);
  await expect(page.getByTestId('funds-count')).toHaveText(fundCountText(1, ALL));

  // A code, typed in lower case.
  await search.fill('aal');
  await expectRows(page, fundRowsOf(fundsFixture, '1y', 'aal'));

  // Several matches keep the 1-year order.
  await search.fill('para');
  const para = fundRowsOf(fundsFixture, '1y', 'para');
  expect(para.map((row) => row.code)).toEqual(['AIS', 'AAL', 'BPV']);
  await expectRows(page, para);
  await expect(page.getByTestId('funds-count')).toHaveText(fundCountText(3, ALL));

  await page.getByTestId('funds-search-clear').click();
  await expect(search).toHaveValue('');
  await expectRows(page, fundRowsOf(fundsFixture));
  await expect(page.getByTestId('funds-count')).toHaveCount(0);
  await expect(page.getByTestId('funds-search-clear')).toHaveCount(0);
});

test('a query with no match shows the empty-result message', async ({ page }) => {
  await page.goto('/funds');
  await expect(page.getByTestId('fund-row')).toHaveCount(ALL);

  await page.getByTestId('funds-search').fill('  xyz ');
  await expect(page.getByTestId('fund-row')).toHaveCount(0);
  await expect(page.getByTestId('funds-empty')).toHaveText(noMatchText('xyz'));
  await expect(page.getByTestId('funds-count')).toHaveCount(0);

  await page.getByTestId('funds-search').fill('');
  await expect(page.getByTestId('funds-empty')).toHaveCount(0);
  await expect(page.getByTestId('fund-row')).toHaveCount(ALL);
});

test('the horizon picker re-sorts the list and shows that horizon, with and without a query', async ({ page }) => {
  await page.goto('/funds');
  const picker = page.getByTestId('horizon-picker');
  await expect(picker.getByRole('tab')).toHaveText(RETURN_HORIZONS.map((h) => h.label));
  await expect(page.getByTestId('horizon-tab-1y')).toHaveAttribute('aria-selected', 'true');

  for (const tab of horizonTabsOf('1y')) {
    await page.getByTestId(`horizon-tab-${tab.key}`).click();
    await expect(page.getByTestId(`horizon-tab-${tab.key}`)).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId(`horizon-tab-${tab.key}`)).toHaveAttribute('aria-label', tab.accessibilityLabel);
    await expect(page.locator('[data-testid^="horizon-tab-"][aria-selected="true"]')).toHaveCount(1);
    await expectRows(page, fundRowsOf(fundsFixture, tab.key));
  }

  // The horizon and the query combine: the 1-month order of the money-market funds.
  await page.getByTestId('horizon-tab-1m').click();
  await page.getByTestId('funds-search').fill('para');
  const rows = fundRowsOf(fundsFixture, '1m', 'para');
  expect(rows.map((row) => row.code)).toEqual(['AIS', 'BPV', 'AAL']);
  await expectRows(page, rows);
});
