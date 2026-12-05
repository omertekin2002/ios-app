import {
  allTypesLabelOf,
  fundCountText,
  fundRowsOf,
  NO_FILTERS,
  noMatchText,
  riskOptionsOf,
  umbrellaOptionsOf,
  type FundFilters,
} from '../src/lib/funds.ts';
import { expect, fundsFixture, test } from './fixture.ts';
import type { Page } from '@playwright/test';

const ALL = fundsFixture.funds.length;
const UMBRELLAS = umbrellaOptionsOf(fundsFixture);
const EQUITY = 'Hisse Senedi Şemsiye Fonu';
const MONEY_MARKET = 'Para Piyasası Şemsiye Fonu';

/** The list shows exactly `rows`, in order, with each row's value, label and VoiceOver label. */
async function expectRows(page: Page, rows: ReturnType<typeof fundRowsOf>) {
  await expect(page.getByTestId('fund-code')).toHaveText(rows.map((row) => row.code));
  await expect(page.getByTestId('fund-return')).toHaveText(rows.map((row) => row.returnText));
  await expect(page.getByTestId('fund-horizon')).toHaveText(rows.map((row) => row.horizonLabel));
  for (const [index, row] of rows.entries()) {
    await expect(page.getByTestId('fund-row').nth(index)).toHaveAttribute('aria-label', row.accessibilityLabel);
  }
}

/** The umbrella chip for a published umbrella name. */
function umbrellaChip(page: Page, umbrella: string) {
  const index = UMBRELLAS.findIndex((option) => option.umbrella === umbrella);
  if (index === -1) throw new Error(`The fixture has no umbrella ${umbrella}`);
  return page.getByTestId('umbrella-chip').nth(index);
}

/** Exactly the chips for `filters` are selected. */
async function expectSelected(page: Page, filters: FundFilters) {
  await expect(page.getByTestId('umbrella-chip-all')).toHaveAttribute('aria-selected', String(filters.umbrella === null));
  for (const [index, option] of UMBRELLAS.entries()) {
    await expect(page.getByTestId('umbrella-chip').nth(index)).toHaveAttribute(
      'aria-selected',
      String(option.umbrella === filters.umbrella),
    );
  }
  for (const option of riskOptionsOf(filters)) {
    await expect(page.getByTestId(`risk-chip-${option.risk}`)).toHaveAttribute('aria-selected', String(option.selected));
  }
}

test('the chips come from the data, labelled for display and for VoiceOver, with nothing filtered', async ({ page }) => {
  await page.goto('/funds');
  await expectRows(page, fundRowsOf(fundsFixture));

  const all = page.getByTestId('umbrella-chip-all');
  await expect(all).toHaveText('All types');
  await expect(all).toHaveAttribute('aria-label', allTypesLabelOf(fundsFixture));
  await expect(page.getByTestId('umbrella-chip')).toHaveText(UMBRELLAS.map((option) => option.label));
  expect(UMBRELLAS.map((option) => option.label).slice(0, 3)).toEqual(['Hisse Senedi', 'Para Piyasası', 'Serbest']);
  for (const [index, option] of UMBRELLAS.entries()) {
    await expect(page.getByTestId('umbrella-chip').nth(index)).toHaveAttribute('aria-label', option.accessibilityLabel);
  }
  await expect(umbrellaChip(page, MONEY_MARKET)).toHaveAttribute('aria-label', 'Fund type: Para Piyasası Şemsiye Fonu, 2 funds');

  for (const option of riskOptionsOf(NO_FILTERS)) {
    const chip = page.getByTestId(`risk-chip-${option.risk}`);
    await expect(chip).toHaveText(String(option.risk));
    await expect(chip).toHaveAttribute('aria-label', `Risk class ${option.risk}`);
  }
  await expectSelected(page, NO_FILTERS);
  await expect(page.getByTestId('funds-count')).toHaveCount(0);
});

test('an umbrella shows only its funds in the horizon order, and "All types" shows every fund again', async ({ page }) => {
  await page.goto('/funds');
  await expect(page.getByTestId('fund-row')).toHaveCount(ALL);

  await umbrellaChip(page, MONEY_MARKET).click();
  const money = { umbrella: MONEY_MARKET, risks: [] };
  await expectSelected(page, money);
  const rows = fundRowsOf(fundsFixture, '1y', '', money);
  expect(rows.map((row) => row.code)).toEqual(['AAL', 'BPV']);
  await expectRows(page, rows);
  await expect(page.getByTestId('funds-count')).toHaveText(fundCountText(2, ALL));

  // Changing the horizon keeps the filter and re-sorts.
  await page.getByTestId('horizon-tab-1m').click();
  await expectSelected(page, money);
  await expectRows(page, fundRowsOf(fundsFixture, '1m', '', money));

  await page.getByTestId('umbrella-chip-all').click();
  await expectSelected(page, NO_FILTERS);
  await expectRows(page, fundRowsOf(fundsFixture, '1m'));
  await expect(page.getByTestId('funds-count')).toHaveCount(0);
});

test('risk chips toggle, hide funds without a published risk, and show every fund once all are off', async ({
  page,
}) => {
  await page.goto('/funds');
  await expect(page.getByTestId('fund-row')).toHaveCount(ALL);

  await page.getByTestId('risk-chip-6').click();
  await expectSelected(page, { umbrella: null, risks: [6] });
  const six = fundRowsOf(fundsFixture, '1y', '', { umbrella: null, risks: [6] });
  expect(six.map((row) => row.code)).toEqual(['PTO', 'IJB', 'AFO']);
  await expectRows(page, six);
  await expect(page.getByTestId('funds-count')).toHaveText(fundCountText(3, ALL));

  await page.getByTestId('risk-chip-7').click();
  const sixSeven = { umbrella: null, risks: [6, 7] };
  await expectSelected(page, sixSeven);
  const rows = fundRowsOf(fundsFixture, '1y', '', sixSeven);
  // AJK and BIY have no published risk.
  expect(rows.map((row) => row.code)).not.toContain('AJK');
  expect(rows.map((row) => row.code)).not.toContain('BIY');
  await expectRows(page, rows);

  await page.getByTestId('risk-chip-6').click();
  await page.getByTestId('risk-chip-7').click();
  await expectSelected(page, NO_FILTERS);
  await expectRows(page, fundRowsOf(fundsFixture));
  await expect(page.getByTestId('fund-code')).toContainText(['AJK']);
  await expect(page.getByTestId('funds-count')).toHaveCount(0);
});

test('filters combine with search, and "Clear filters" on the empty state keeps the query', async ({ page }) => {
  await page.goto('/funds');
  await expect(page.getByTestId('fund-row')).toHaveCount(ALL);

  // Umbrella "Hisse Senedi" + risk 6 + "pto" → only PTO.
  await umbrellaChip(page, EQUITY).click();
  await page.getByTestId('risk-chip-6').click();
  const equitySix = { umbrella: EQUITY, risks: [6] };
  await page.getByTestId('funds-search').fill('pto');
  const pto = fundRowsOf(fundsFixture, '1y', 'pto', equitySix);
  expect(pto.map((row) => row.code)).toEqual(['PTO']);
  await expectRows(page, pto);
  await expect(page.getByTestId('funds-count')).toHaveText(fundCountText(1, ALL));

  // A query the filters exclude: the empty state names the filters.
  await page.getByTestId('funds-search').fill('deniz');
  await expect(page.getByTestId('fund-row')).toHaveCount(0);
  await expect(page.getByTestId('funds-empty')).toHaveText(noMatchText('deniz', equitySix));
  await expect(page.getByTestId('funds-empty')).toHaveText('No funds match “deniz” with these filters.');
  await expect(page.getByTestId('funds-count')).toHaveCount(0);

  await page.getByTestId('funds-clear-filters').click();
  await expectSelected(page, NO_FILTERS);
  await expect(page.getByTestId('funds-search')).toHaveValue('deniz');
  await expectRows(page, fundRowsOf(fundsFixture, '1y', 'deniz'));
  await expect(page.getByTestId('funds-empty')).toHaveCount(0);
});

test('filters alone can empty the list, and the plain no-match text has no "Clear filters"', async ({ page }) => {
  await page.goto('/funds');
  await expect(page.getByTestId('fund-row')).toHaveCount(ALL);

  // No fixture fund has risk 2.
  await page.getByTestId('risk-chip-2').click();
  await expect(page.getByTestId('fund-row')).toHaveCount(0);
  await expect(page.getByTestId('funds-empty')).toHaveText('No funds match these filters.');
  await page.getByTestId('funds-clear-filters').click();
  await expectRows(page, fundRowsOf(fundsFixture));

  await page.getByTestId('funds-search').fill('xyz');
  await expect(page.getByTestId('funds-empty')).toHaveText(noMatchText('xyz'));
  await expect(page.getByTestId('funds-clear-filters')).toHaveCount(0);
});
