/**
 * Annual-yield alerts on futures contracts: set on a contract's screen, listed on the board while past
 * their threshold (in every market), checked again on each refresh, saved on the device, and kept
 * when the contract leaves the file. Expected texts are written out; the fixture's USDTRYF2027 has no
 * `updated_at`, so its times are the snapshot's `generated_at` (07:42).
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';

import type { Page } from '@playwright/test';

import { ALERTS_KEY, type ContractAlert } from '../src/data/market/alerts.ts';
import { MARKET_URL } from '../src/data/market/fetch.ts';
import { ALERT_NOTE, NOT_CHECKED_YET } from '../src/lib/alerts.ts';
import { NO_LONGER_LISTED } from '../src/lib/contract-detail.ts';
import { expect, test } from './fixture.ts';

type RawContract = { symbol: string; annualized_yield_percent: number | null; updated_at: string | null };
type RawMarket = { contracts: RawContract[] };
type RawSnapshot = { generated_at: string; markets: Record<string, RawMarket> };

const RAW = JSON.parse(
  readFileSync(path.join(__dirname, '..', 'src', 'data', 'market', 'fixtures', 'market.v4.json'), 'utf8'),
) as RawSnapshot;
const FIRST = JSON.stringify(RAW);

/** A newer snapshot (generated five minutes later, 07:47) with USDTRYF2027's published yield at `value`. */
function laterWith(value: number | null): string {
  const usd = RAW.markets.USDTRY as RawMarket;
  const contracts = usd.contracts.map((contract) =>
    contract.symbol === 'USDTRYF2027' ? { ...contract, annualized_yield_percent: value } : contract,
  );
  return JSON.stringify({
    ...RAW,
    generated_at: '2026-12-02T07:47:47+03:00',
    markets: { ...RAW.markets, USDTRY: { ...usd, contracts } },
  });
}

let body = FIRST;

test.beforeEach(async ({ page, feed }) => {
  void feed;
  body = FIRST;
  // Registered after the shared fixture's route, so it answers MARKET_URL first.
  await page.route(MARKET_URL, (route) => route.fulfill({ status: 200, contentType: 'application/json', body }));
});

/** As if the app went to the background and came back: the market refreshes. */
async function backgroundAndReturn(page: Page) {
  for (const state of ['hidden', 'visible']) {
    await page.evaluate((visibility) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
      document.dispatchEvent(new Event('visibilitychange'));
    }, state);
  }
}

async function storedAlerts(page: Page): Promise<unknown> {
  const text = await page.evaluate((key) => window.localStorage.getItem(key), ALERTS_KEY);
  return text === null ? null : JSON.parse(text);
}

/** Stores `value` as the alerts entry, as if an earlier session had saved it, then opens `url`. */
async function seedAlerts(page: Page, value: string, url = '/') {
  await page.goto('/');
  await page.evaluate(([key, stored]) => window.localStorage.setItem(key, stored), [ALERTS_KEY, value] as const);
  await page.goto(url);
}

/** Sets an alert on a contract's screen: direction, threshold text, Save. */
async function setAlert(page: Page, direction: 'above' | 'below', text: string) {
  await page.getByTestId(`alert-direction-tab-${direction}`).click();
  await page.getByTestId('alert-threshold').fill(text);
  await page.getByTestId('alert-save').click();
}

async function expectStatus(page: Page, lines: string[]) {
  await expect(page.getByTestId('alert-status-line')).toHaveText(lines);
}

async function expectBoardRows(page: Page, rows: Array<[text: string, label: string]>) {
  if (rows.length === 0) {
    await expect(page.getByTestId('contract-row').first()).toBeVisible();
    await expect(page.getByTestId('alerts-section')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Alerts', exact: true })).toHaveCount(0);
    return;
  }
  await expect(page.getByRole('heading', { name: 'Alerts', exact: true })).toBeVisible();
  const shown = page.getByTestId('alert-row');
  await expect(shown).toHaveText(rows.map(([text]) => text));
  for (const [index, [, label]] of rows.entries()) {
    await expect(shown.nth(index)).toHaveAttribute('role', 'button');
    await expect(shown.nth(index)).toHaveAttribute('aria-label', label);
  }
}

test('the contract screen\'s Alert section is labelled for VoiceOver and sits below History', async ({ page }) => {
  await page.goto('/contract/USDTRY/USDTRYZ2026');
  const heading = page.getByTestId('alert-heading');
  await expect(heading).toHaveAttribute('role', 'heading');
  await expect(heading).toHaveText('Alert');
  // Below the whole History section, so outside the chart's touch area.
  await expect(page.getByTestId('history-chart-touch')).toBeVisible();
  const history = await page.getByTestId('contract-history').boundingBox();
  const box = await page.getByTestId('alert-section').boundingBox();
  if (history === null || box === null) throw new Error('expected the chart and the section on screen');
  expect(box.y).toBeGreaterThanOrEqual(history.y + history.height - 1);

  await expect(page.getByTestId('alert-direction-switcher')).toHaveAttribute('role', 'tablist');
  await expect(page.getByTestId('alert-direction-switcher')).toHaveAttribute('aria-label', 'Alert direction');
  await expect(page.getByTestId('alert-direction-tab-above')).toHaveAttribute(
    'aria-label',
    'Alert when the annual yield is above the threshold',
  );
  await expect(page.getByTestId('alert-direction-tab-above')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('alert-direction-tab-below')).toHaveAttribute('aria-selected', 'false');
  await expect(page.getByTestId('alert-threshold')).toHaveAttribute('aria-label', 'Alert threshold, annual yield in percent');
  await expect(page.getByTestId('alert-threshold')).toHaveAttribute('inputmode', 'decimal');
  await expect(page.getByTestId('alert-save')).toHaveAttribute('aria-label', 'Save the alert on USDTRYZ2026');
  await expect(page.getByTestId('alert-remove')).toHaveCount(0);
  await expect(page.getByTestId('alert-status')).toHaveCount(0);
  await expect(page.getByTestId('alert-note')).toHaveText(ALERT_NOTE);
  // No alert: the board has no Alerts section.
  await page.goto('/');
  await expectBoardRows(page, []);
});

test('an alert past its threshold shows on the board with its published yield and time, and removing it hides the section', async ({
  page,
}) => {
  await page.goto('/');
  await page.goto('/contract/USDTRY/USDTRYF2027');
  await setAlert(page, 'above', '30');
  await expectStatus(page, ['Above 30.00% since 07:42.', 'Last checked 07:42 at 35.70%.']);
  await expect(page.getByTestId('alert-remove')).toHaveAttribute('aria-label', 'Remove the alert on USDTRYF2027');
  await expect(page.getByTestId('alert-threshold')).toHaveValue('30');
  expect(await storedAlerts(page)).toEqual({
    alerts: [
      {
        kind: 'contract-yield',
        market: 'USDTRY',
        symbol: 'USDTRYF2027',
        direction: 'above',
        threshold: 30,
        state: {
          side: 'past',
          sinceAt: '2026-12-02T07:42:47+03:00',
          lastCheckedAt: '2026-12-02T07:42:47+03:00',
          lastValue: 35.69711029197755,
          snapshotAt: '2026-12-02T07:42:47+03:00',
        },
      },
    ],
  });

  await page.goBack();
  await expectBoardRows(page, [['USDTRYF2027 · above 30.00% · 35.70% at 07:42', 'USDTRYF2027, above 30.00%, 35.70% at 07:42']]);
  // Below the freshness banner, above the spot header.
  const section = await page.getByTestId('alerts-section').boundingBox();
  const banner = await page.getByTestId('freshness-banner').boundingBox();
  const spot = await page.getByTestId('spot-header').boundingBox();
  if (section === null || banner === null || spot === null) throw new Error('expected the board on screen');
  expect(section.y).toBeGreaterThanOrEqual(banner.y + banner.height - 1);
  expect(spot.y).toBeGreaterThanOrEqual(section.y + section.height - 1);

  // The row opens the contract, whose Remove hides the section.
  await page.getByTestId('alert-row').click();
  await expect(page).toHaveURL(/\/contract\/USDTRY\/USDTRYF2027$/);
  await page.getByTestId('alert-remove').click();
  await expect(page.getByTestId('alert-status')).toHaveCount(0);
  await expect(page.getByTestId('alert-threshold')).toHaveValue('');
  expect(await storedAlerts(page)).toEqual({ alerts: [] });
  await page.goBack();
  await expectBoardRows(page, []);
});

test('an alert not past its threshold is saved but not listed on the board', async ({ page }) => {
  await page.goto('/');
  await page.goto('/contract/USDTRY/USDTRYF2027');
  await setAlert(page, 'below', '30');
  await expectStatus(page, ['Not below 30.00% since 07:42.', 'Last checked 07:42 at 35.70%.']);
  await page.goBack();
  await expectBoardRows(page, []);
});

test('alerts of every market show on the board while USD/TRY is selected, in the file\'s order', async ({ page }) => {
  await page.goto('/contract/EURTRY/EURTRYZ2026');
  await setAlert(page, 'above', '39');
  await page.goto('/contract/USDTRY/USDTRYF2027');
  await setAlert(page, 'above', '35');
  await page.goto('/');
  await expect(page.getByTestId('market-tab-USDTRY')).toHaveAttribute('aria-selected', 'true');
  await expectBoardRows(page, [
    ['USDTRYF2027 · above 35.00% · 35.70% at 07:42', 'USDTRYF2027, above 35.00%, 35.70% at 07:42'],
    ['EURTRYZ2026 · above 39.00% · 39.49% at 07:42', 'EURTRYZ2026, above 39.00%, 39.49% at 07:42'],
  ]);
  // The board's own market switch doesn't change them.
  await page.getByTestId('market-tab-XAUTRY').click();
  await expect(page.getByTestId('alert-row')).toHaveCount(2);
  await page.getByTestId('alert-row').nth(1).click();
  await expect(page).toHaveURL(/\/contract\/EURTRY\/EURTRYZ2026$/);
});

test('a newer snapshot with the yield back under the threshold drops the row, and the contract says when it moved', async ({
  page,
}) => {
  await page.goto('/contract/USDTRY/USDTRYF2027');
  await setAlert(page, 'above', '35');
  await page.goto('/');
  await expectBoardRows(page, [['USDTRYF2027 · above 35.00% · 35.70% at 07:42', 'USDTRYF2027, above 35.00%, 35.70% at 07:42']]);

  // A null yield in a newer file changes nothing.
  body = laterWith(null);
  await backgroundAndReturn(page);
  await expect(page.getByTestId('data-caption')).toContainText('07:47');
  await expect(page.getByTestId('alert-row')).toHaveCount(1);

  body = laterWith(34.5);
  await backgroundAndReturn(page);
  await expectBoardRows(page, []);

  await page.goto('/contract/USDTRY/USDTRYF2027');
  await expectStatus(page, [
    'Not above 35.00% since 07:47 (above from 07:42).',
    'Went from above to not above between 07:42 and 07:47.',
    'Last checked 07:47 at 34.50%.',
  ]);
});

test('alerts and their state survive a reload', async ({ page }) => {
  await page.goto('/contract/USDTRY/USDTRYF2027');
  await setAlert(page, 'above', '35');
  body = laterWith(36.25);
  await page.reload();
  await expectStatus(page, ['Above 35.00% since 07:42.', 'Last checked 07:47 at 36.25%.']);
  await page.reload();
  await expectStatus(page, ['Above 35.00% since 07:42.', 'Last checked 07:47 at 36.25%.']);
  await expect(page.getByTestId('alert-threshold')).toHaveValue('35');
  await expect(page.getByTestId('alert-direction-tab-above')).toHaveAttribute('aria-selected', 'true');
  await page.goto('/');
  await expectBoardRows(page, [['USDTRYF2027 · above 35.00% · 36.25% at 07:47', 'USDTRYF2027, above 35.00%, 36.25% at 07:47']]);
});

test('invalid input can\'t be saved and says why', async ({ page }) => {
  await page.goto('/contract/USDTRY/USDTRYF2027');
  await page.getByTestId('alert-save').click();
  await expect(page.getByTestId('alert-error')).toHaveText('Enter an annual yield in percent, e.g. 35.5.');
  await page.getByTestId('alert-threshold').fill('35,5');
  await expect(page.getByTestId('alert-error')).toHaveCount(0);
  await page.getByTestId('alert-save').click();
  await expect(page.getByTestId('alert-error')).toHaveText('Write decimals with “.”, e.g. 35.5.');
  await page.getByTestId('alert-threshold').fill('high');
  await page.getByTestId('alert-save').click();
  await expect(page.getByTestId('alert-error')).toHaveText('Enter a number, e.g. 35.5.');
  await expect(page.getByTestId('alert-status')).toHaveCount(0);
  expect(await storedAlerts(page)).toBeNull();
});

test('a corrupt alerts value opens with no alerts and no crash, and saving replaces it', async ({ page }) => {
  for (const corrupt of ['{"alerts":', '{"alerts":[{"market":"USDTRY"}]}', '["USDTRYF2027"]']) {
    await seedAlerts(page, corrupt);
    await expectBoardRows(page, []);
  }
  await page.goto('/contract/USDTRY/USDTRYF2027');
  await expect(page.getByTestId('alert-status')).toHaveCount(0);
  await setAlert(page, 'above', '30');
  await expect(page.getByTestId('alert-status-line').first()).toHaveText('Above 30.00% since 07:42.');
  expect((await storedAlerts(page)) as { alerts: ContractAlert[] }).toMatchObject({
    alerts: [{ market: 'USDTRY', symbol: 'USDTRYF2027', threshold: 30 }],
  });
});

test('a contract that leaves the file keeps its alert; its no-longer-listed screen shows it and can remove it', async ({
  page,
}) => {
  const saved: ContractAlert = {
    kind: 'contract-yield',
    market: 'USDTRY',
    symbol: 'USDTRYX2025',
    direction: 'above',
    threshold: 35,
    state: {
      side: 'past',
      sinceAt: '2026-11-28T10:20:00+03:00',
      lastCheckedAt: '2026-11-28T14:20:00+03:00',
      lastValue: 35.44,
      snapshotAt: '2026-11-28T14:21:00+03:00',
    },
  };
  await seedAlerts(page, JSON.stringify({ alerts: [saved] }));
  // Not listed by the file, so not on the board, and its saved state is untouched.
  await expectBoardRows(page, []);
  expect(await storedAlerts(page)).toEqual({ alerts: [saved] });

  await page.goto('/contract/USDTRY/USDTRYX2025');
  await expect(page.getByTestId('contract-not-listed')).toContainText(NO_LONGER_LISTED);
  await expect(page.getByTestId('alert-heading')).toHaveText('Alert');
  await expect(page.getByTestId('alert-condition')).toHaveText('Above 35.00%');
  await expectStatus(page, ['Above 35.00% since 28 Nov 2026 10:20.', 'Last checked 28 Nov 2026 14:20 at 35.44%.']);
  await expect(page.getByTestId('alert-threshold')).toHaveCount(0);
  // On a short screen the message and the saved alert scroll, so the whole status can be read.
  await page.setViewportSize({ width: 390, height: 360 });
  const scroll = page.getByTestId('contract-not-listed-scroll');
  expect(await scroll.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
  await page.getByTestId('alert-note').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('alert-note')).toBeInViewport();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId('alert-remove').click();
  await expect(page.getByTestId('alert-section')).toHaveCount(0);
  expect(await storedAlerts(page)).toEqual({ alerts: [] });
  await page.reload();
  await expect(page.getByTestId('contract-not-listed')).toBeVisible();
  await expect(page.getByTestId('alert-section')).toHaveCount(0);
});

test('a just-set alert reads "Not checked yet" while the contract has no published yield', async ({ page }) => {
  body = laterWith(null);
  await page.goto('/contract/USDTRY/USDTRYF2027');
  await setAlert(page, 'above', '1');
  await expectStatus(page, [NOT_CHECKED_YET]);
  await page.goto('/');
  await expectBoardRows(page, []);
});

test.describe('with a Turkish region', () => {
  test.use({ locale: 'tr-TR' });

  test('35,5 saves 35.5 and shows as 35,50%; 35.5 can\'t be saved', async ({ page }) => {
    await page.goto('/');
    await page.goto('/contract/USDTRY/USDTRYF2027');
    await expect(page.getByTestId('alert-threshold')).toHaveAttribute('placeholder', 'e.g. 35,5');
    await page.getByTestId('alert-threshold').fill('35.5');
    await page.getByTestId('alert-save').click();
    await expect(page.getByTestId('alert-error')).toHaveText('Write decimals with “,”, e.g. 35,5.');
    expect(await storedAlerts(page)).toBeNull();

    await setAlert(page, 'above', '35,5');
    await expectStatus(page, ['Above 35,50% since 07:42.', 'Last checked 07:42 at 35,70%.']);
    await expect(page.getByTestId('alert-threshold')).toHaveValue('35,5');
    expect(await storedAlerts(page)).toMatchObject({ alerts: [{ threshold: 35.5, direction: 'above' }] });
    await page.goBack();
    await expectBoardRows(page, [['USDTRYF2027 · above 35,50% · 35,70% at 07:42', 'USDTRYF2027, above 35,50%, 35,70% at 07:42']]);
  });
});
