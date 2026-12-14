/**
 * A board row whose contract's published `updated_at` falls on an earlier Istanbul day than the
 * file's `market_date` says when it last traded, under its days to maturity: "Last update Mon 16:37",
 * or "Last update 20 Nov 17:00" a week or more back. VoiceOver ends the row's label with it. A market
 * where no contract has traded on `market_date` yet shows no cue at all.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';

import type { Page } from '@playwright/test';

import { CONTRACT_PINS_KEY } from '../src/data/market/contract-pins.ts';
import { MARKET_URL } from '../src/data/market/fetch.ts';
import { parseMarketSnapshot } from '../src/data/market/schema.ts';
import { contractAccessibilityLabel } from '../src/lib/board.ts';
import { expect, marketOf, test } from './fixture.ts';

type RawContract = Record<string, unknown> & { symbol: string };
type Raw = { market_date: string; markets: Record<string, { contracts: RawContract[] }> };

function rawFixture(): Raw {
  return JSON.parse(
    readFileSync(path.join(__dirname, '..', 'src', 'data', 'market', 'fixtures', 'market.v4.json'), 'utf8'),
  ) as Raw;
}

function contractsOf(raw: Raw, key: string, atLeast: number): RawContract[] {
  const contracts = raw.markets[key]?.contracts;
  if (contracts === undefined || contracts.length < atLeast) throw new Error(`The fixture has too few ${key} contracts`);
  return contracts;
}

/**
 * The fixture (market date Tue 1 Dec 2026) with USD/TRY's contracts updated on that day and on
 * earlier ones, and every EUR/TRY contract last updated the day before (a market not yet open).
 */
function staleFixture(): Raw {
  const raw = rawFixture();
  expect(raw.market_date).toBe('2026-12-01');
  const usd = contractsOf(raw, 'USDTRY', 15);
  // [0] keeps 2026-12-01T18:09:00+03:00: on the market date, so the market is armed.
  usd[1]!['updated_at'] = '2026-11-27T18:09:00+03:00'; // Friday, before a weekend
  usd[2]!['updated_at'] = '2026-11-30T21:30:00Z'; // 00:30 on 1 Dec in Istanbul: no cue
  usd[3]!['updated_at'] = '2026-11-30T20:45:00Z'; // 23:45 on Mon 30 Nov in Istanbul
  usd[4]!['updated_at'] = '2026-11-20T17:00:00+03:00'; // 11 days back: named by date
  usd[5]!['updated_at'] = 'not a time'; // unreadable: no cue
  // [14] keeps 2026-11-30T16:37:00+03:00.
  for (const contract of contractsOf(raw, 'EURTRY', 1)) contract['updated_at'] = '2026-11-30T17:00:00+03:00';
  return raw;
}

const EXPECTED_USD: Record<number, { text: string; spoken: string }> = {
  1: { text: 'Last update Fri 18:09', spoken: 'Last update Friday 18:09' },
  3: { text: 'Last update Mon 23:45', spoken: 'Last update Monday 23:45' },
  4: { text: 'Last update 20 Nov 17:00', spoken: 'Last update 20 November 17:00' },
  14: { text: 'Last update Mon 16:37', spoken: 'Last update Monday 16:37' },
};

async function serve(page: Page, raw: Raw) {
  await page.route(MARKET_URL, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(raw) }),
  );
}

async function pinAndOpen(page: Page, pins: Array<{ market: string; symbol: string }>) {
  await page.goto('/');
  await page.evaluate(
    ([key, stored]) => window.localStorage.setItem(key, stored),
    [CONTRACT_PINS_KEY, JSON.stringify({ pins })] as const,
  );
  await page.goto('/');
}

test('the committed fixture marks only the contract last updated on an earlier day', async ({ page }) => {
  const usd = marketOf('USDTRY');
  await page.goto('/');
  const rows = page.getByTestId('contract-row');
  await expect(rows).toHaveCount(usd.contracts.length);
  await expect(rows.getByTestId('contract-last-update')).toHaveCount(1);
  const marked = rows.nth(14);
  await expect(marked.getByTestId('contract-label')).toHaveText(usd.contracts[14]!.label);
  await expect(marked.getByTestId('contract-last-update')).toHaveText('Last update Mon 16:37');
  await expect(marked).toHaveAttribute(
    'aria-label',
    contractAccessibilityLabel(usd.contracts[14]!, usd.priceDigits, null, EXPECTED_USD[14]!),
  );
  await expect(marked).toHaveAttribute('aria-label', /to maturity\. Last update Monday 16:37\.$/);
  // A contract updated on the market date, and those with no published update, are unchanged.
  await expect(rows.nth(0)).toHaveAttribute('aria-label', contractAccessibilityLabel(usd.contracts[0]!, usd.priceDigits));
  await expect(rows.nth(1)).toHaveAttribute('aria-label', contractAccessibilityLabel(usd.contracts[1]!, usd.priceDigits));

  // The cue sits under the days to maturity, on the row's left side.
  const label = await marked.getByTestId('contract-label').boundingBox();
  const days = await marked.getByText('days', { exact: false }).first().boundingBox();
  const cue = await marked.getByTestId('contract-last-update').boundingBox();
  if (label === null || days === null || cue === null) throw new Error('expected the label, days and cue on screen');
  expect(Math.abs(cue.x - label.x)).toBeLessThan(2);
  expect(cue.y).toBeGreaterThanOrEqual(days.y + days.height - 1);

  // EUR/TRY and XAU/TRY publish no update times: no cues.
  for (const key of ['EURTRY', 'XAUTRY']) {
    await page.getByTestId(`market-tab-${key}`).click();
    await expect(rows).toHaveCount(marketOf(key).contracts.length);
    await expect(rows.getByTestId('contract-last-update')).toHaveCount(0);
  }
});

test('stale rows say when they last traded, fresh and unreadable ones say nothing', async ({ page }) => {
  const raw = staleFixture();
  const snapshot = parseMarketSnapshot(raw);
  const usd = snapshot.markets['USDTRY']!;
  await serve(page, raw);
  await page.goto('/');

  const rows = page.getByTestId('contract-row');
  await expect(rows).toHaveCount(usd.contracts.length);
  for (const [index, contract] of usd.contracts.entries()) {
    const row = rows.nth(index);
    const expected = EXPECTED_USD[index] ?? null;
    if (expected === null) {
      await expect(row.getByTestId('contract-last-update')).toHaveCount(0);
    } else {
      await expect(row.getByTestId('contract-last-update')).toHaveText(expected.text);
    }
    await expect(row).toHaveAttribute('aria-label', contractAccessibilityLabel(contract, usd.priceDigits, null, expected));
  }
  // Never a duration, a "stale" label or anything computed from the prices.
  await expect(rows.getByText(/ ago\b|stale|liquid/i)).toHaveCount(0);

  // Every EUR/TRY contract was last updated the day before: the market isn't armed, nothing is marked.
  await page.getByTestId('market-tab-EURTRY').click();
  const eur = snapshot.markets['EURTRY']!;
  await expect(rows).toHaveCount(eur.contracts.length);
  await expect(rows.getByTestId('contract-last-update')).toHaveCount(0);
  for (const [index, contract] of eur.contracts.entries()) {
    await expect(rows.nth(index)).toHaveAttribute('aria-label', contractAccessibilityLabel(contract, eur.priceDigits));
  }
});

test('a pinned row shows the same cue as its row in the list, and an unlisted pin shows none', async ({ page }) => {
  const raw = staleFixture();
  const usd = parseMarketSnapshot(raw).markets['USDTRY']!;
  await serve(page, raw);
  const stale = usd.contracts[4]!;
  const fresh = usd.contracts[0]!;
  await pinAndOpen(page, [
    { market: 'USDTRY', symbol: stale.symbol },
    { market: 'USDTRY', symbol: fresh.symbol },
    { market: 'USDTRY', symbol: 'USDTRYX2025' },
  ]);

  // Pinned rows follow the list's order, then the unlisted pin.
  const pinned = page.getByTestId('pinned-row');
  await expect(pinned).toHaveCount(3);
  await expect(pinned.nth(0).getByTestId('contract-last-update')).toHaveCount(0);
  await expect(pinned.nth(0)).toHaveAttribute('aria-label', contractAccessibilityLabel(fresh, usd.priceDigits));
  await expect(pinned.nth(1).getByTestId('contract-last-update')).toHaveText('Last update 20 Nov 17:00');
  await expect(pinned.nth(1)).toHaveAttribute(
    'aria-label',
    contractAccessibilityLabel(stale, usd.priceDigits, null, EXPECTED_USD[4]!),
  );
  const listed = page.getByTestId('contract-row').nth(4);
  expect(await pinned.nth(1).innerText()).toBe(await listed.innerText());

  await expect(pinned.nth(2).getByTestId('contract-last-update')).toHaveCount(0);
  await expect(pinned.nth(2)).toHaveAttribute('aria-label', 'USDTRYX2025, no longer listed.');
});

test('pinned rows in a market not yet open show no cue', async ({ page }) => {
  const raw = staleFixture();
  const eur = parseMarketSnapshot(raw).markets['EURTRY']!;
  await serve(page, raw);
  await pinAndOpen(page, [{ market: 'EURTRY', symbol: eur.contracts[0]!.symbol }]);
  await page.getByTestId('market-tab-EURTRY').click();
  const pinned = page.getByTestId('pinned-row');
  await expect(pinned).toHaveCount(1);
  await expect(pinned.getByTestId('contract-last-update')).toHaveCount(0);
  await expect(pinned).toHaveAttribute('aria-label', contractAccessibilityLabel(eur.contracts[0]!, eur.priceDigits));
});
