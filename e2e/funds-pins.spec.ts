import { readFileSync } from 'node:fs';
import path from 'node:path';

import type { Page } from '@playwright/test';

import { FUNDS_URL } from '../src/data/funds/fetch.ts';
import { FUND_PINS_KEY } from '../src/data/funds/pins.ts';
import { FUND_NO_LONGER_LISTED } from '../src/lib/fund-detail.ts';
import { fundCountText, fundRowsOf, type ReturnHorizon } from '../src/lib/funds.ts';
import { ALL_FUNDS_HEADER, PIN_NOT_LISTED, PINNED_HEADER, pinnedRowsOf } from '../src/lib/pins.ts';
import { expect, fundsFixture, test } from './fixture.ts';

const ALL = fundsFixture.funds.length;

/** Stores `value` as the pins entry, as if an earlier session had saved it, then opens `url`. */
async function seedPins(page: Page, value: string, url = '/funds') {
  await page.goto('/');
  await page.evaluate(([key, stored]) => window.localStorage.setItem(key, stored), [FUND_PINS_KEY, value] as const);
  await page.goto(url);
}

function pins(codes: string[]): string {
  return JSON.stringify({ codes });
}

/** The Pinned section shows exactly the rows `pinnedRowsOf` gives, in order, with each value. */
async function expectPinned(page: Page, codes: string[], horizon: ReturnHorizon = '1y') {
  const expected = pinnedRowsOf(fundsFixture, codes, horizon);
  const section = page.getByTestId('pinned-section');
  await expect(page.getByRole('heading', { name: PINNED_HEADER, exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: ALL_FUNDS_HEADER, exact: true })).toBeVisible();
  await expect(section.getByTestId('fund-code')).toHaveText(expected.map((pin) => pin.row.code));
  const rows = page.getByTestId('pinned-row');
  await expect(rows).toHaveCount(expected.length);
  for (const [index, pin] of expected.entries()) {
    const row = rows.nth(index);
    await expect(row).toHaveAttribute('role', 'button');
    await expect(row).toHaveAttribute('aria-label', pin.row.accessibilityLabel);
    if (pin.kind === 'fund') {
      await expect(row.getByTestId('fund-return')).toHaveText(pin.row.returnText);
      await expect(row.getByTestId('fund-horizon')).toHaveText(pin.row.horizonLabel);
    } else {
      await expect(row.getByTestId('pinned-not-listed')).toHaveText(PIN_NOT_LISTED);
    }
  }
  // The full list is unchanged below the section.
  await expect(page.getByTestId('fund-row')).toHaveCount(ALL);
}

async function expectNoPinned(page: Page) {
  await expect(page.getByTestId('fund-row')).toHaveCount(ALL);
  await expect(page.getByTestId('pinned-section')).toHaveCount(0);
  await expect(page.getByTestId('pinned-row')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: PINNED_HEADER, exact: true })).toHaveCount(0);
}

/** The header star says `Pin CODE` or `Unpin CODE` and is selected only when pinned. */
async function expectStar(page: Page, code: string, pinned: boolean) {
  const star = page.getByTestId('fund-pin');
  await expect(star).toHaveAttribute('role', 'button');
  await expect(star).toHaveAttribute('aria-label', `${pinned ? 'Unpin' : 'Pin'} ${code}`);
  await expect(star).toHaveAttribute('aria-selected', String(pinned));
}

/** Hides then shows the page, which React Native Web's AppState reports as background, then active. */
async function backgroundAndReturn(page: Page) {
  for (const state of ['hidden', 'visible']) {
    await page.evaluate((visibility) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
      document.dispatchEvent(new Event('visibilitychange'));
    }, state);
  }
}

test('with no pins the tab looks as it did, with no Pinned section', async ({ page }) => {
  await page.goto('/funds');
  await expectNoPinned(page);
  await expect(page.getByTestId('fund-code')).toHaveText(fundRowsOf(fundsFixture).map((row) => row.code));
});

test('a fund pinned on its detail screen shows in the Pinned section after Back, survives a reload and can be unpinned', async ({
  page,
}) => {
  await page.goto('/funds');
  await expectNoPinned(page);

  await page.getByTestId('fund-row').filter({ hasText: 'AAL' }).click();
  await expect(page).toHaveURL(/\/fund\/AAL$/);
  await expectStar(page, 'AAL', false);
  await page.getByTestId('fund-pin').click();
  await expectStar(page, 'AAL', true);

  await page.goBack();
  await expect(page).toHaveURL(/\/funds$/);
  await expectPinned(page, ['AAL']);
  await expect(page.getByTestId('pinned-row').getByTestId('fund-return')).toHaveText('39.11%');
  // Above the full list.
  const section = await page.getByTestId('pinned-section').boundingBox();
  const firstRow = await page.getByTestId('fund-row').first().boundingBox();
  if (section === null || firstRow === null) throw new Error('expected the section and the list on screen');
  expect(firstRow.y).toBeGreaterThanOrEqual(section.y + section.height - 1);

  // Saved on the device: a reload opens on the same pins.
  await page.reload();
  await expectPinned(page, ['AAL']);

  // Tapping the pinned row opens the fund, whose star can unpin it.
  await page.getByTestId('pinned-row').click();
  await expect(page).toHaveURL(/\/fund\/AAL$/);
  await expect(page.getByTestId('fund-detail-name')).toHaveText(fundsFixture.funds.find((f) => f.code === 'AAL')?.name ?? '');
  await expectStar(page, 'AAL', true);
  await page.getByTestId('fund-pin').click();
  await expectStar(page, 'AAL', false);
  await page.goBack();
  await expectNoPinned(page);

  await page.reload();
  await expectNoPinned(page);
});

test('the Pinned rows follow the horizon like the list, and unpinning the last one removes the section', async ({ page }) => {
  await seedPins(page, pins(['BPV', 'AAL', 'DHV']));
  await expectPinned(page, ['BPV', 'AAL', 'DHV'], '1y');
  // 1 yr: DHV, AAL, then BPV, which publishes no 1-year return.
  await expect(page.getByTestId('pinned-section').getByTestId('fund-code')).toHaveText(['DHV', 'AAL', 'BPV']);

  for (const horizon of ['1m', '3m', '5y', '1y'] as const) {
    await page.getByTestId(`horizon-tab-${horizon}`).click();
    await expectPinned(page, ['BPV', 'AAL', 'DHV'], horizon);
    // The same relative order as the full list.
    const listOrder = fundRowsOf(fundsFixture, horizon)
      .map((row) => row.code)
      .filter((code) => ['BPV', 'AAL', 'DHV'].includes(code));
    await expect(page.getByTestId('pinned-section').getByTestId('fund-code')).toHaveText(listOrder);
  }

  for (const [code, left] of [
    ['DHV', ['BPV', 'AAL']],
    ['BPV', ['AAL']],
  ] as const) {
    await page.getByTestId('pinned-row').filter({ hasText: code }).click();
    await page.getByTestId('fund-pin').click();
    await page.goBack();
    await expectPinned(page, [...left]);
  }
  await page.getByTestId('pinned-row').click();
  await page.getByTestId('fund-pin').click();
  await page.goBack();
  await expectNoPinned(page);
});

test('a search or filter hides the Pinned section and the count is unchanged', async ({ page }) => {
  await seedPins(page, pins(['AAL', 'DHV']));
  await expectPinned(page, ['AAL', 'DHV']);

  await page.getByTestId('funds-search').fill('para');
  const para = fundRowsOf(fundsFixture, '1y', 'para');
  await expect(page.getByTestId('pinned-section')).toHaveCount(0);
  await expect(page.getByTestId('fund-code')).toHaveText(para.map((row) => row.code));
  await expect(page.getByTestId('funds-count')).toHaveText(fundCountText(para.length, ALL));

  // Whitespace alone is not a search.
  await page.getByTestId('funds-search').fill('   ');
  await expectPinned(page, ['AAL', 'DHV']);

  await page.getByTestId('funds-search').fill('');
  await page.getByTestId('risk-chip-1').click();
  const risk1 = fundRowsOf(fundsFixture, '1y', '', { umbrella: null, risks: [1] });
  await expect(page.getByTestId('pinned-section')).toHaveCount(0);
  await expect(page.getByTestId('funds-count')).toHaveText(fundCountText(risk1.length, ALL));
  await page.getByTestId('risk-chip-1').click();
  await expectPinned(page, ['AAL', 'DHV']);

  await page.getByTestId('umbrella-chip').first().click();
  await expect(page.getByTestId('pinned-section')).toHaveCount(0);
  await expect(page.getByTestId('funds-count')).toBeVisible();
  await page.getByTestId('umbrella-chip-all').click();
  await expectPinned(page, ['AAL', 'DHV']);
});

test('a pinned code the file no longer lists shows as no longer listed and can be unpinned from its screen', async ({
  page,
}) => {
  await seedPins(page, pins(['NOPE', 'AAL']));
  await expectPinned(page, ['NOPE', 'AAL']);
  const unlisted = page.getByTestId('pinned-row').filter({ hasText: 'NOPE' });
  await expect(unlisted).toHaveAttribute('aria-label', 'NOPE, no longer listed.');

  await unlisted.click();
  await expect(page).toHaveURL(/\/fund\/NOPE$/);
  await expect(page.getByTestId('fund-not-listed')).toContainText(FUND_NO_LONGER_LISTED);
  await expectStar(page, 'NOPE', true);
  await page.getByTestId('fund-pin').click();
  await expectStar(page, 'NOPE', false);

  await page.getByTestId('fund-back').click();
  await expect(page).toHaveURL(/\/funds$/);
  await expectPinned(page, ['AAL']);
  await page.reload();
  await expectPinned(page, ['AAL']);
});

test.describe('when a refresh drops a pinned fund and a later one brings it back', () => {
  const raw = JSON.parse(
    readFileSync(path.join(__dirname, '..', 'src', 'data', 'funds', 'fixtures', 'funds.trimmed.json'), 'utf8'),
  ) as { funds: { code: string }[] };
  const withoutAal = JSON.stringify({ ...raw, funds: raw.funds.filter((fund) => fund.code !== 'AAL') });
  const full = JSON.stringify(raw);
  let body = withoutAal;

  test.beforeEach(async ({ page, feed }) => {
    void feed;
    body = withoutAal;
    // Registered after the shared fixture's route, so it answers FUNDS_URL first.
    await page.route(FUNDS_URL, (route) => route.fulfill({ status: 200, contentType: 'application/json', body }));
  });

  test('the pin stays and shows normally again', async ({ page }) => {
    await seedPins(page, pins(['AAL', 'DHV']));
    await expect(page.getByTestId('fund-row')).toHaveCount(ALL - 1);
    const rows = page.getByTestId('pinned-row');
    await expect(page.getByTestId('pinned-section').getByTestId('fund-code')).toHaveText(['DHV', 'AAL']);
    await expect(rows.nth(1).getByTestId('pinned-not-listed')).toHaveText(PIN_NOT_LISTED);

    body = full;
    await backgroundAndReturn(page);
    await expectPinned(page, ['AAL', 'DHV']);
    await expect(page.getByTestId('pinned-not-listed')).toHaveCount(0);
  });
});

test('a corrupt pins entry reads as no pins, and pinning replaces it', async ({ page }) => {
  await seedPins(page, '{"codes":"AAL"');
  await expectNoPinned(page);

  await page.goto('/fund/DHV');
  await expectStar(page, 'DHV', false);
  await page.getByTestId('fund-pin').click();
  await expectStar(page, 'DHV', true);
  expect(await page.evaluate((key) => window.localStorage.getItem(key), FUND_PINS_KEY)).toBe(pins(['DHV']));
});

test('a refused write keeps the pin for the session without an error', async ({ page }) => {
  await page.addInitScript((key) => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name: string, value: string) {
      if (name === key) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      return setItem.call(this, name, value);
    };
  }, FUND_PINS_KEY);
  await page.goto('/funds');
  await page.getByTestId('fund-row').filter({ hasText: 'AAL' }).click();
  await page.getByTestId('fund-pin').click();
  await expectStar(page, 'AAL', true);
  await page.goBack();
  await expectPinned(page, ['AAL']);
  expect(await page.evaluate((key) => window.localStorage.getItem(key), FUND_PINS_KEY)).toBeNull();

  // Not saved, so a reload opens without it.
  await page.reload();
  await expectNoPinned(page);
});

test('pins alone never download funds.json: the board stays fund-free', async ({ page, feed }) => {
  await seedPins(page, pins(['AAL']), '/');
  await expect(page.getByTestId('spot-header')).toBeVisible();
  await expect.poll(() => feed.requests).toBeGreaterThan(0);
  expect(feed.fundsRequests).toBe(0);

  await page.getByTestId('tab-funds').click();
  await expectPinned(page, ['AAL']);
  expect(feed.fundsRequests).toBe(1);
});
