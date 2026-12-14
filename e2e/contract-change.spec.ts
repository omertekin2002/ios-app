/**
 * Each contract row on the board shows its published `change_percent` on the price line, written and
 * coloured as the spot header writes its change: green up, red down, the text colour at zero, "—" in
 * the text colour when the file publishes none. Nothing is computed from the price, bid or ask.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import { MARKET_URL } from '../src/data/market/fetch.ts';
import { CONTRACT_PINS_KEY } from '../src/data/market/contract-pins.ts';
import { contractAccessibilityLabel } from '../src/lib/board.ts';
import { formatSignedPercent } from '../src/lib/format.ts';
import { lastUpdateCuesOf } from '../src/lib/last-update.ts';
import { expect, fixture, marketOf, test } from './fixture.ts';

const GREEN = 'rgb(52, 199, 89)';
const RED = 'rgb(255, 59, 48)';

/** The colour a row's change should have: the spot header's rule, against the row's own text colour. */
async function expectChangeColor(row: Locator, value: number | null) {
  const change = row.getByTestId('contract-change');
  if (value !== null && value > 0) return expect(change).toHaveCSS('color', GREEN);
  if (value !== null && value < 0) return expect(change).toHaveCSS('color', RED);
  const neutral = await row.getByTestId('contract-label').evaluate((element) => getComputedStyle(element).color);
  await expect(change).toHaveCSS('color', neutral);
}

/** A row's price: the text just before its change on the price line. */
function priceOf(row: Locator): Locator {
  return row.getByTestId('contract-change').locator('xpath=preceding-sibling::*[1]');
}

/** Every row of `key` shows its contract's published change, coloured, in the label between price and yield. */
async function expectRowChanges(page: Page, key: string) {
  const market = marketOf(key);
  const rows = page.getByTestId('contract-row');
  await expect(rows).toHaveCount(market.contracts.length);
  await expect(rows.getByTestId('contract-change')).toHaveText(
    market.contracts.map((contract) => formatSignedPercent(contract.changePercent)),
  );
  // A row last updated on an earlier day than the market date ends its label with that cue (last-update.spec.ts).
  const cues = lastUpdateCuesOf(market.contracts, fixture.marketDate);
  for (const [index, contract] of market.contracts.entries()) {
    const row = rows.nth(index);
    await expectChangeColor(row, contract.changePercent);
    const cue = cues.get(contract.symbol) ?? null;
    await expect(row).toHaveAttribute('aria-label', contractAccessibilityLabel(contract, market.priceDigits, null, cue));
  }
}

test('every contract row shows its published change, coloured as the spot header colours its change', async ({
  page,
}) => {
  const usd = marketOf('USDTRY');
  // The fixture covers all three colours.
  expect(usd.contracts.some((c) => (c.changePercent ?? 0) > 0)).toBe(true);
  expect(usd.contracts.some((c) => (c.changePercent ?? 0) < 0)).toBe(true);
  expect(usd.contracts.some((c) => c.changePercent === 0)).toBe(true);

  await page.goto('/');
  await expectRowChanges(page, 'USDTRY');
  // On the price line, after the price: the first row reads "52.1200 -0.07%".
  const first = page.getByTestId('contract-row').first();
  await expect(first).toContainText('52.1200');
  await expect(first.getByTestId('contract-change')).toHaveText('-0.07%');
  await expect(first).toHaveAttribute(
    'aria-label',
    /: last price 52\.1200, price change -0\.07%, annual yield 35\.44%, 30 days to maturity\.$/,
  );
  const price = await first.getByText('52.1200', { exact: true }).boundingBox();
  const change = await first.getByTestId('contract-change').boundingBox();
  if (price === null || change === null) throw new Error('expected the price and change on screen');
  expect(change.x).toBeGreaterThanOrEqual(price.x + price.width);
  expect(Math.abs(change.y + change.height - (price.y + price.height))).toBeLessThan(4);

  // The spot header's change and a row's change use the same colours.
  await expect(page.getByTestId('spot-header').getByText('+0.10%', { exact: true })).toHaveCSS('color', GREEN);

  await page.getByTestId('market-tab-XAUTRY').click();
  await expectRowChanges(page, 'XAUTRY');
});

test('a pinned contract row shows the same change as its row in the list', async ({ page }) => {
  const usd = marketOf('USDTRY');
  const pinned = usd.contracts[8];
  if (pinned === undefined) throw new Error('The fixture has too few USD/TRY contracts');
  await page.goto('/');
  await page.evaluate(
    ([key, stored]) => window.localStorage.setItem(key, stored),
    [CONTRACT_PINS_KEY, JSON.stringify({ pins: [{ market: 'USDTRY', symbol: pinned.symbol }] })] as const,
  );
  await page.goto('/');
  const row = page.getByTestId('pinned-row');
  await expect(row).toHaveCount(1);
  await expect(row.getByTestId('contract-change')).toHaveText(formatSignedPercent(pinned.changePercent));
  await expectChangeColor(row, pinned.changePercent);
});

test('a contract with no published change shows "—" in the text colour and says so to VoiceOver', async ({
  page,
}) => {
  // The fixture with no published change (null) on its first two contracts, the second made unavailable, and
  // the third unavailable with a published change.
  const raw = JSON.parse(
    readFileSync(path.join(__dirname, '..', 'src', 'data', 'market', 'fixtures', 'market.v4.json'), 'utf8'),
  ) as { markets: Record<string, { contracts: Array<Record<string, unknown>> }> };
  const contracts = raw.markets['USDTRY']?.contracts;
  if (contracts === undefined) throw new Error('The fixture has no USD/TRY contracts');
  const [first, second, third] = contracts as Array<Record<string, unknown>>;
  if (first === undefined || second === undefined || third === undefined) throw new Error('too few contracts');
  // A missing value is never computed from the prices, which stay published.
  first['change_percent'] = null;
  second['change_percent'] = null;
  second['status'] = 'unavailable';
  // An unavailable contract that still publishes a change shows it, muted.
  third['change_percent'] = 0.29;
  third['status'] = 'unavailable';
  await page.route(MARKET_URL, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(raw) }),
  );

  await page.goto('/');
  const rows = page.getByTestId('contract-row');
  for (const index of [0, 1]) {
    const row = rows.nth(index);
    await expect(row.getByTestId('contract-change')).toHaveText('—');
    await expectChangeColor(row, null);
    await expect(row).toHaveAttribute('aria-label', /, price change not available, annual yield /);
  }
  // Unavailable contracts keep their status tag and their muted price and change; available ones don't.
  for (const index of [1, 2]) {
    const row = rows.nth(index);
    await expect(row.getByTestId('contract-status')).toHaveText('unavailable');
    await expect(row.getByTestId('contract-change')).toHaveCSS('opacity', '0.4');
    await expect(priceOf(row)).toHaveCSS('opacity', '0.4');
  }
  await expect(rows.nth(2).getByTestId('contract-change')).toHaveText('+0.29%');
  await expectChangeColor(rows.nth(2), 0.29);
  await expect(rows.nth(2)).toHaveAttribute('aria-label', /, price change \+0\.29%, annual yield /);
  await expect(rows.nth(0).getByTestId('contract-change')).toHaveCSS('opacity', '1');
  await expect(priceOf(rows.nth(0))).toHaveCSS('opacity', '1');
  // The next row is untouched.
  const fourth = marketOf('USDTRY').contracts[3];
  await expect(rows.nth(3).getByTestId('contract-change')).toHaveText(formatSignedPercent(fourth?.changePercent));
});
