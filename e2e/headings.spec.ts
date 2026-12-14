/**
 * VoiceOver's structure on the four screens, through the web build's ARIA: the headings its rotor
 * jumps between (in screen order), the filter chips' names with their group, and the Funds tab's
 * result count as a live region.
 */

import type { Locator, Page } from '@playwright/test';

import { FUND_PINS_KEY } from '../src/data/funds/pins.ts';
import { CONTRACT_PINS_KEY } from '../src/data/market/contract-pins.ts';
import { spotAccessibilityLabel } from '../src/lib/board.ts';
import { contractDetailGroups, contractDetailTitle, findContract } from '../src/lib/contract-detail.ts';
import { ALL_CONTRACTS_HEADER, CONTRACTS_HEADER, PINNED_HEADER } from '../src/lib/contract-pins.ts';
import { findFund, fundDetailGroups, fundDetailHeader } from '../src/lib/fund-detail.ts';
import {
  fundCountText,
  fundRowsOf,
  FUNDS_HEADER,
  noMatchText,
  riskOptionsOf,
  NO_FILTERS,
  umbrellaOptionsOf,
} from '../src/lib/funds.ts';
import { ALL_FUNDS_HEADER } from '../src/lib/pins.ts';
import { expect, fixture, fundsFixture, marketOf, test } from './fixture.ts';

const ALL = fundsFixture.funds.length;

/** Every heading's accessible name, in document order (the order VoiceOver's rotor steps through). */
async function headings(page: Page): Promise<string[]> {
  return page
    .getByRole('heading')
    .evaluateAll((elements) => elements.map((el) => el.getAttribute('aria-label') ?? el.textContent ?? ''));
}

/** `first` comes before `second` in the document, so VoiceOver reads it first. */
async function expectBefore(first: Locator, second: Locator) {
  const handle = await second.elementHandle();
  const before = await first.evaluate(
    (a, b) => b !== null && Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING),
    handle,
  );
  expect(before).toBe(true);
}

async function seed(page: Page, key: string, value: string, url: string) {
  await page.goto('/');
  await page.evaluate(([k, v]) => window.localStorage.setItem(k, v), [key, value] as const);
  await page.goto(url);
}

test('the board heads its contract list "Contracts" when the market has no pins', async ({ page }) => {
  const market = marketOf(fixture.defaultMarket);
  await page.goto('/');
  await expect(page.getByTestId('contract-row')).toHaveCount(market.contracts.length);
  await expect.poll(() => headings(page)).toEqual([
    'Futures',
    spotAccessibilityLabel(market),
    'Implied annual yield',
    CONTRACTS_HEADER,
  ]);
  const heading = page.getByRole('heading', { name: CONTRACTS_HEADER, exact: true });
  await expect(heading).toHaveText(CONTRACTS_HEADER);
  await expectBefore(page.getByTestId('yield-curve'), heading);
  await expectBefore(heading, page.getByTestId('contract-row').first());
  await expectBefore(page.getByTestId('contract-row').last(), page.getByTestId('data-caption'));
  await expect(page.getByRole('heading', { name: ALL_CONTRACTS_HEADER, exact: true })).toHaveCount(0);
});

test('with pins, the board keeps its "Pinned" and "All contracts" headings and no "Contracts" one', async ({ page }) => {
  const market = marketOf(fixture.defaultMarket);
  const symbol = market.contracts[1]!.symbol;
  await seed(page, CONTRACT_PINS_KEY, JSON.stringify({ pins: [{ market: market.key, symbol }] }), '/');
  await expect(page.getByTestId('pinned-row')).toHaveCount(1);
  await expect.poll(() => headings(page)).toEqual([
    'Futures',
    spotAccessibilityLabel(market),
    'Implied annual yield',
    PINNED_HEADER,
    ALL_CONTRACTS_HEADER,
  ]);
  await expect(page.getByTestId('contracts-header')).toHaveCount(0);
});

test('the Funds tab heads its list "Funds" until a search or filter narrows it', async ({ page }) => {
  await page.goto('/funds');
  await expect(page.getByTestId('fund-row')).toHaveCount(ALL);
  // The tab's navigation title, then the list's heading.
  await expect.poll(() => headings(page)).toEqual(['Funds', FUNDS_HEADER]);
  const heading = page.getByTestId('funds-header');
  await expect(heading).toHaveAttribute('role', 'heading');
  await expect(heading).toHaveText(FUNDS_HEADER);
  await expectBefore(page.getByTestId('risk-filter'), heading);
  await expectBefore(heading, page.getByTestId('fund-row').first());

  // While a search narrows the list, its count line is the list's first element instead.
  await page.getByTestId('funds-search').fill('deniz');
  await expect(page.getByTestId('funds-count')).toBeVisible();
  await expect(page.getByTestId('funds-header')).toHaveCount(0);
  await expect.poll(() => headings(page)).toEqual(['Funds']);
  await expectBefore(page.getByTestId('funds-count'), page.getByTestId('fund-row').first());

  await page.getByTestId('funds-search-clear').click();
  await expect(page.getByTestId('funds-header')).toBeVisible();
});

test('with pins, the Funds tab keeps its "Pinned" and "All funds" headings and no "Funds" one', async ({ page }) => {
  await seed(page, FUND_PINS_KEY, JSON.stringify({ codes: ['AAL'] }), '/funds');
  await expect(page.getByTestId('pinned-row')).toHaveCount(1);
  await expect.poll(() => headings(page)).toEqual(['Funds', PINNED_HEADER, ALL_FUNDS_HEADER]);
  await expect(page.getByTestId('funds-header')).toHaveCount(0);
});

test('a fund\'s name, "Price history", "Returns" and "Details" are its headings, in that order', async ({ page }) => {
  const fund = findFund(fundsFixture, 'AAL')!;
  const header = fundDetailHeader(fund);
  const groups = fundDetailGroups(fund);
  await page.goto('/fund/AAL');
  await expect(page.getByTestId('fund-detail')).toBeVisible();
  await expect.poll(() => headings(page)).toEqual([
    'AAL',
    header.accessibilityLabel,
    'Price history',
    ...groups.map((group) => group.heading),
  ]);
  expect(groups.map((group) => group.heading)).toEqual(['Returns', 'Details']);
  // The name, umbrella and risk still read as one element, now a heading.
  const block = page.getByTestId('fund-detail-header');
  await expect(block).toHaveAttribute('role', 'heading');
  await expect(block).toHaveAttribute('aria-label', header.accessibilityLabel);
  await expect(page.getByTestId('fund-detail-name')).toHaveText(header.name);
  // Each group's heading is visible and sits right above its rows.
  for (const group of groups) {
    const heading = page.getByTestId(`detail-heading-${group.key}`);
    await expect(heading).toHaveText(group.heading);
    const rows = page.getByTestId(`detail-group-${group.key}`).locator('[data-testid^="detail-row-"]');
    await expect(rows).toHaveCount(group.rows.length);
    await expectBefore(heading, rows.first());
  }
  await expectBefore(page.getByTestId('price-chart'), page.getByTestId('detail-heading-returns'));
});

test('a contract\'s "History" comes first, then its "Alert", then its rows under "Prices", "Session", "Yield and maturity" and "Data"', async ({ page }) => {
  const match = findContract(fixture, 'USDTRY', 'USDTRYZ2026')!;
  const groups = contractDetailGroups(match.contract, match.market);
  await page.goto('/contract/USDTRY/USDTRYZ2026');
  await expect(page.getByTestId('contract-detail')).toBeVisible();
  await expect.poll(() => headings(page)).toEqual([
    contractDetailTitle(match.contract, match.market),
    'History',
    'Alert',
    'Prices',
    'Session',
    'Yield and maturity',
    'Data',
  ]);
  for (const group of groups) {
    const rows = page.getByTestId(`detail-group-${group.key}`).locator('[data-testid^="detail-row-"]');
    await expect(rows).toHaveCount(group.rows.length);
    await expect(rows.first()).toHaveAttribute('aria-label', group.rows[0]!.accessibilityLabel);
    await expectBefore(page.getByTestId(`detail-heading-${group.key}`), rows.first());
  }
  await expectBefore(page.getByTestId('detail-row-source'), page.getByTestId('data-caption'));
  await expectBefore(page.getByTestId('history-chart'), page.getByTestId('detail-heading-prices'));
});

test('the filter chips name their group; their visible text is unchanged', async ({ page }) => {
  await page.goto('/funds');
  await expect(page.getByTestId('fund-row')).toHaveCount(ALL);
  for (const option of riskOptionsOf(NO_FILTERS)) {
    const chip = page.getByRole('button', { name: `Risk class ${option.risk}`, exact: true });
    await expect(chip).toHaveText(String(option.risk));
  }
  await expect(page.getByRole('button', { name: `Fund type: All types, ${ALL} funds`, exact: true })).toHaveText(
    'All types',
  );
  for (const option of umbrellaOptionsOf(fundsFixture)) {
    const chip = page.getByRole('button', { name: `Fund type: ${option.umbrella}, `, exact: false }).first();
    await expect(chip).toHaveAttribute('aria-label', option.accessibilityLabel);
    await expect(chip).toHaveText(option.label);
  }
  // The rows that hold the chips carry no label of their own, which iOS would ignore.
  await expect(page.getByTestId('risk-filter')).not.toHaveAttribute('aria-label');
  await expect(page.getByTestId('umbrella-filter')).not.toHaveAttribute('aria-label');
});

test('the result count and the no-match text are polite live regions', async ({ page }) => {
  await page.goto('/funds');
  await expect(page.getByTestId('fund-row')).toHaveCount(ALL);
  // Nothing to announce while the full list shows.
  await expect(page.locator('[aria-live="polite"]')).toHaveCount(0);

  await page.getByTestId('funds-search').fill('deniz');
  const shown = fundRowsOf(fundsFixture, '1y', 'deniz').length;
  const live = page.locator('[aria-live="polite"]');
  await expect(live).toHaveCount(1);
  await expect(live).toHaveText(fundCountText(shown, ALL));
  await expect(live).toHaveAttribute('data-testid', 'funds-count');

  await page.getByTestId('risk-chip-3').click();
  const narrowed = fundRowsOf(fundsFixture, '1y', 'deniz', { umbrella: null, risks: [3] }).length;
  expect(narrowed).toBe(0);
  await expect(live).toHaveText(noMatchText('deniz', { umbrella: null, risks: [3] }));
  await expect(live).toHaveAttribute('data-testid', 'funds-empty');

  await page.getByTestId('funds-clear-filters').click();
  await expect(live).toHaveText(fundCountText(shown, ALL));
});
