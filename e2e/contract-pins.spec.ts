import type { Page } from '@playwright/test';

import { FUND_PINS_KEY } from '../src/data/funds/pins.ts';
import { CONTRACT_PINS_KEY, type ContractPin } from '../src/data/market/contract-pins.ts';
import { contractAccessibilityLabel } from '../src/lib/board.ts';
import { NO_LONGER_LISTED } from '../src/lib/contract-detail.ts';
import { ALL_CONTRACTS_HEADER, PIN_NOT_LISTED, PINNED_HEADER, pinnedContractRowsOf } from '../src/lib/contract-pins.ts';
import { lastUpdateCuesOf } from '../src/lib/last-update.ts';
import { expect, fixture, marketOf, test } from './fixture.ts';

/** Stores `value` as the contract pins entry, as if an earlier session had saved it, then opens `url`. */
async function seedPins(page: Page, value: string, url = '/') {
  await page.goto('/');
  await page.evaluate(([key, stored]) => window.localStorage.setItem(key, stored), [CONTRACT_PINS_KEY, value] as const);
  await page.goto(url);
}

function pins(...list: ContractPin[]): string {
  return JSON.stringify({ pins: list });
}

function pin(market: string, symbol: string): ContractPin {
  return { market, symbol };
}

/** The board shows `key`'s full contract list. */
async function expectFullList(page: Page, key: string) {
  const market = marketOf(key);
  await expect(page.getByTestId(`market-tab-${key}`)).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('contract-row')).toHaveCount(market.contracts.length);
}

/**
 * The Pinned section shows exactly the rows `pinnedContractRowsOf` gives for `key`, in order, each
 * reading like the same contract's row in the full list, above an "All contracts" header and the
 * unchanged full list.
 */
async function expectPinned(page: Page, key: string, stored: ContractPin[]) {
  const market = marketOf(key);
  const expected = pinnedContractRowsOf(market, stored);
  await expectFullList(page, key);
  const section = page.getByTestId('pinned-section');
  await expect(page.getByRole('heading', { name: PINNED_HEADER, exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: ALL_CONTRACTS_HEADER, exact: true })).toBeVisible();
  await expect(section.getByTestId('contract-label')).toHaveText(
    expected.map((row) => (row.kind === 'contract' ? row.contract.label : row.row.symbol)),
  );
  const rows = page.getByTestId('pinned-row');
  await expect(rows).toHaveCount(expected.length);
  for (const [index, row] of expected.entries()) {
    const pinned = rows.nth(index);
    await expect(pinned).toHaveAttribute('role', 'button');
    if (row.kind === 'contract') {
      const cue = lastUpdateCuesOf(market.contracts, fixture.marketDate).get(row.contract.symbol) ?? null;
      const label = contractAccessibilityLabel(row.contract, market.priceDigits, null, cue);
      await expect(pinned).toHaveAttribute('aria-label', label);
      // The same text as the full list's row for that contract.
      const listed = page.getByTestId('contract-row').and(page.getByLabel(label, { exact: true }));
      await expect(listed).toHaveCount(1);
      expect(await pinned.innerText()).toBe(await listed.innerText());
    } else {
      await expect(pinned).toHaveAttribute('aria-label', row.row.accessibilityLabel);
      await expect(pinned.getByTestId('pinned-not-listed')).toHaveText(PIN_NOT_LISTED);
    }
  }
  // The section sits above the full list.
  const box = await section.boundingBox();
  const firstRow = await page.getByTestId('contract-row').first().boundingBox();
  if (box === null || firstRow === null) throw new Error('expected the section and the list on screen');
  expect(firstRow.y).toBeGreaterThanOrEqual(box.y + box.height - 1);
}

async function expectNoPinned(page: Page, key = 'USDTRY') {
  await expectFullList(page, key);
  await expect(page.getByTestId('pinned-section')).toHaveCount(0);
  await expect(page.getByTestId('pinned-row')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: PINNED_HEADER, exact: true })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: ALL_CONTRACTS_HEADER, exact: true })).toHaveCount(0);
}

/** The header star says `Pin SYMBOL` or `Unpin SYMBOL` and is selected only when pinned. */
async function expectStar(page: Page, symbol: string, pinned: boolean) {
  const star = page.getByTestId('contract-pin');
  await expect(star).toHaveAttribute('role', 'button');
  await expect(star).toHaveAttribute('aria-label', `${pinned ? 'Unpin' : 'Pin'} ${symbol}`);
  await expect(star).toHaveAttribute('aria-selected', String(pinned));
  await expect(star).toHaveText(pinned ? '★' : '☆');
}

test('with no pins the board looks as it did, with no Pinned section', async ({ page }) => {
  await page.goto('/');
  await expectNoPinned(page);
});

test('a contract pinned on its detail screen shows in the Pinned section after Back, survives a reload and can be unpinned', async ({
  page,
}) => {
  const usd = marketOf('USDTRY');
  const contract = usd.contracts[2];
  if (contract === undefined) throw new Error('The fixture has too few USD/TRY contracts');
  const stored = [pin('USDTRY', contract.symbol)];

  await page.goto('/');
  await expectNoPinned(page);
  await page.getByTestId('contract-row').nth(2).click();
  await expect(page).toHaveURL(new RegExp(`/contract/USDTRY/${contract.symbol}$`));
  await expectStar(page, contract.symbol, false);
  await page.getByTestId('contract-pin').click();
  await expectStar(page, contract.symbol, true);
  expect(await page.evaluate((key) => window.localStorage.getItem(key), CONTRACT_PINS_KEY)).toBe(pins(...stored));

  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
  await expectPinned(page, 'USDTRY', stored);

  // Saved on the device: a reload opens on the same pins.
  await page.reload();
  await expectPinned(page, 'USDTRY', stored);

  // Tapping the pinned row opens the contract, whose star can unpin it.
  await page.getByTestId('pinned-row').click();
  await expect(page).toHaveURL(new RegExp(`/contract/USDTRY/${contract.symbol}$`));
  await expect(page.getByTestId('contract-detail')).toBeVisible();
  await expectStar(page, contract.symbol, true);
  await page.getByTestId('contract-pin').click();
  await expectStar(page, contract.symbol, false);
  await page.goBack();
  await expectNoPinned(page);

  await page.reload();
  await expectNoPinned(page);
});

test('pinned rows follow the file\'s order, each market shows only its own pins, and unpinning the last removes the section', async ({
  page,
}) => {
  const usd = marketOf('USDTRY');
  const eur = marketOf('EURTRY');
  const [first, , third] = usd.contracts;
  const last = usd.contracts.at(-1);
  const eurPin = eur.contracts[1];
  if (first === undefined || third === undefined || last === undefined || eurPin === undefined) {
    throw new Error('The fixture has too few contracts');
  }
  const stored = [
    pin('USDTRY', last.symbol),
    pin('EURTRY', eurPin.symbol),
    pin('USDTRY', first.symbol),
    pin('USDTRY', third.symbol),
  ];
  await seedPins(page, pins(...stored));
  await expectPinned(page, 'USDTRY', stored);
  // The board's order, not the pin order.
  await expect(page.getByTestId('pinned-section').getByTestId('contract-label')).toHaveText([
    first.label,
    third.label,
    last.label,
  ]);

  await page.getByTestId('market-tab-EURTRY').click();
  await expectPinned(page, 'EURTRY', stored);
  await expect(page.getByTestId('pinned-row')).toHaveCount(1);

  // XAU/TRY has no pins: the board is unchanged.
  await page.getByTestId('market-tab-XAUTRY').click();
  await expectNoPinned(page, 'XAUTRY');

  // Unpin EUR/TRY's only pin: its section goes, USD/TRY's stays.
  await page.getByTestId('market-tab-EURTRY').click();
  await page.getByTestId('pinned-row').click();
  await expect(page).toHaveURL(new RegExp(`/contract/EURTRY/${eurPin.symbol}$`));
  await page.getByTestId('contract-pin').click();
  await expectStar(page, eurPin.symbol, false);
  await page.goBack();
  await expectNoPinned(page, 'EURTRY');

  await page.getByTestId('market-tab-USDTRY').click();
  const left = stored.filter((p) => p.market === 'USDTRY');
  await expectPinned(page, 'USDTRY', left);
  await page.reload();
  await expectPinned(page, 'USDTRY', left);
});

test('a pinned symbol the file no longer lists shows as no longer listed and can be unpinned from its screen', async ({
  page,
}) => {
  const first = marketOf('USDTRY').contracts[0];
  if (first === undefined) throw new Error('The fixture has no USD/TRY contracts');
  const stored = [pin('USDTRY', 'USDTRYX2025'), pin('USDTRY', first.symbol)];
  await seedPins(page, pins(...stored));
  await expectPinned(page, 'USDTRY', stored);
  const unlisted = page.getByTestId('pinned-row').filter({ hasText: 'USDTRYX2025' });
  await expect(unlisted).toHaveAttribute('aria-label', 'USDTRYX2025, no longer listed.');
  // After the listed pin.
  await expect(page.getByTestId('pinned-row').nth(1)).toHaveAttribute('aria-label', 'USDTRYX2025, no longer listed.');

  await unlisted.click();
  await expect(page).toHaveURL(/\/contract\/USDTRY\/USDTRYX2025$/);
  await expect(page.getByTestId('contract-not-listed')).toContainText(NO_LONGER_LISTED);
  await expectStar(page, 'USDTRYX2025', true);
  await page.getByTestId('contract-pin').click();
  await expectStar(page, 'USDTRYX2025', false);

  await page.getByTestId('contract-back').click();
  await expect(page).toHaveURL(/\/$/);
  await expectPinned(page, 'USDTRY', [stored[1] as ContractPin]);
  await page.reload();
  await expectPinned(page, 'USDTRY', [stored[1] as ContractPin]);
});

test('a contract can be pinned from a deep link to a symbol the file does not list', async ({ page }) => {
  await page.goto('/contract/USDTRY/USDTRYV2025');
  await expect(page.getByTestId('contract-not-listed')).toContainText(NO_LONGER_LISTED);
  await expectStar(page, 'USDTRYV2025', false);
  await page.getByTestId('contract-pin').click();
  await expectStar(page, 'USDTRYV2025', true);
  await page.getByTestId('contract-back').click();
  await expectPinned(page, 'USDTRY', [pin('USDTRY', 'USDTRYV2025')]);
});

test('a corrupt pins entry reads as no pins, and pinning replaces it', async ({ page }) => {
  for (const corrupt of ['{"pins":"USDTRYZ2026"', '{"pins":[{"market":"USDTRY"}]}', '["USDTRYZ2026"]']) {
    await seedPins(page, corrupt);
    await expectNoPinned(page);
  }

  const symbol = marketOf('USDTRY').contracts[0]?.symbol ?? '';
  await page.goto(`/contract/USDTRY/${symbol}`);
  await expectStar(page, symbol, false);
  await page.getByTestId('contract-pin').click();
  await expectStar(page, symbol, true);
  expect(await page.evaluate((key) => window.localStorage.getItem(key), CONTRACT_PINS_KEY)).toBe(
    pins(pin('USDTRY', symbol)),
  );
});

test('contract pins and fund pins are kept apart', async ({ page, feed }) => {
  const symbol = marketOf('USDTRY').contracts[0]?.symbol ?? '';
  await page.goto('/');
  await page.evaluate((key) => window.localStorage.setItem(key, '{"codes":["AAL"]}'), FUND_PINS_KEY);
  await page.goto(`/contract/USDTRY/${symbol}`);
  await page.getByTestId('contract-pin').click();
  await expectStar(page, symbol, true);
  await page.goBack();
  await expectPinned(page, 'USDTRY', [pin('USDTRY', symbol)]);

  expect(await page.evaluate((key) => window.localStorage.getItem(key), FUND_PINS_KEY)).toBe('{"codes":["AAL"]}');
  // Pins alone never download funds.json.
  expect(feed.fundsRequests).toBe(0);

  await page.getByTestId('tab-funds').click();
  await expect(page.getByTestId('pinned-section').getByTestId('fund-code')).toHaveText(['AAL']);
});

test('a refused write keeps the pin for the session without an error', async ({ page }) => {
  await page.addInitScript((key) => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name: string, value: string) {
      if (name === key) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      return setItem.call(this, name, value);
    };
  }, CONTRACT_PINS_KEY);
  const symbol = marketOf('USDTRY').contracts[0]?.symbol ?? '';
  await page.goto('/');
  await page.getByTestId('contract-row').first().click();
  await page.getByTestId('contract-pin').click();
  await expectStar(page, symbol, true);
  await page.goBack();
  await expectPinned(page, 'USDTRY', [pin('USDTRY', symbol)]);
  expect(await page.evaluate((key) => window.localStorage.getItem(key), CONTRACT_PINS_KEY)).toBeNull();

  // Not saved, so a reload opens without it.
  await page.reload();
  await expectNoPinned(page);
});
