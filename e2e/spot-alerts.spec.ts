/**
 * Spot price alerts: set from the board's spot alert button on a market's spot screen, listed in the
 * board's Alerts section while past their threshold (in every market, the spot before its market's
 * contracts), checked again on each refresh, saved on the device with the contract alerts, and kept
 * when the market leaves the file. Expected texts are written out: the fixture's USD/TRY spot is
 * 50.83667, published 2026-12-01 18:00, in a file generated 2026-12-02 07:42.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';

import type { Page } from '@playwright/test';

import { ALERTS_KEY, type Alert, type ContractAlert, type SpotAlert } from '../src/data/market/alerts.ts';
import { MARKET_URL } from '../src/data/market/fetch.ts';
import { ALERT_NOTE, NOT_CHECKED_YET } from '../src/lib/alerts.ts';
import { spotAccessibilityLabel } from '../src/lib/board.ts';
import { MARKET_NO_LONGER_LISTED } from '../src/lib/contract-detail.ts';
import { expect, fixture, test } from './fixture.ts';

type RawSpot = { last: number; updated_at: string | null };
type RawMarket = { spot: RawSpot };
type RawSnapshot = { generated_at: string; markets: Record<string, RawMarket> };

const RAW = JSON.parse(
  readFileSync(path.join(__dirname, '..', 'src', 'data', 'market', 'fixtures', 'market.v4.json'), 'utf8'),
) as RawSnapshot;
const FIRST = JSON.stringify(RAW);

/** A newer snapshot (generated at 07:47) with USD/TRY's spot at `last`, published at 07:45. */
function laterWithUsdSpot(last: number): string {
  const usd = RAW.markets.USDTRY as RawMarket;
  return JSON.stringify({
    ...RAW,
    generated_at: '2026-12-02T07:47:47+03:00',
    markets: { ...RAW.markets, USDTRY: { ...usd, spot: { ...usd.spot, last, updated_at: '2026-12-02T07:45:00+03:00' } } },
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

/** Stores `alerts` as the alerts entry, as if an earlier session had saved them, then opens `url`. */
async function seedAlerts(page: Page, alerts: Alert[], url = '/') {
  await page.goto('/');
  await page.evaluate(([key, stored]) => window.localStorage.setItem(key, stored), [ALERTS_KEY, JSON.stringify({ alerts })] as const);
  await page.goto(url);
}

/** Sets an alert on the open screen: direction, threshold text, Save. */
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

async function expectSpotButton(page: Page, text: string, label: string) {
  const button = page.getByTestId('spot-alert-button');
  await expect(button).toHaveText(text);
  await expect(button).toHaveAttribute('role', 'button');
  await expect(button).toHaveAttribute('aria-label', label);
}

const USD_SPOT_51: SpotAlert = {
  kind: 'spot-price',
  market: 'USDTRY',
  direction: 'above',
  threshold: 51,
  state: {
    side: 'notPast',
    sinceAt: '2026-12-01T18:00:00+03:00',
    lastCheckedAt: '2026-12-01T18:00:00+03:00',
    lastValue: 50.83667,
    snapshotAt: '2026-12-02T07:42:47+03:00',
  },
};

test('the board\'s spot alert button opens the spot screen; the spot header stays a heading', async ({ page }) => {
  const usd = fixture.markets.USDTRY!;
  await page.goto('/');
  const header = page.getByTestId('spot-header');
  await expect(header).toHaveAttribute('role', 'heading');
  await expect(header).toHaveAttribute('aria-label', spotAccessibilityLabel(usd));
  // The button is outside the heading, so VoiceOver reads both.
  await expect(header.getByTestId('spot-alert-button')).toHaveCount(0);
  await expectSpotButton(page, 'Spot alert', 'Spot alert for USD/TRY');

  await page.getByTestId('spot-alert-button').click();
  await expect(page).toHaveURL(/\/spot\/USDTRY$/);
  await expect(page.getByText('USD/TRY spot', { exact: true }).first()).toBeVisible();
  // The board stays mounted under the spot screen on the web build, so look inside the screen.
  const screen = page.getByTestId('spot-detail');
  await expect(screen.getByTestId('spot-last')).toHaveText('50.8367');
  await expect(screen.getByTestId('spot-header')).toContainText('+0.10%');
  await expect(screen.getByTestId('spot-header')).toHaveAttribute('role', 'heading');
  await expect(screen.getByTestId('spot-alert-button')).toHaveCount(0);
  await expect(page.getByTestId('spot-updated')).toHaveText('Updated 2026-12-01 18:00 (UTC+03:00).');
  const heading = page.getByTestId('alert-heading');
  await expect(heading).toHaveAttribute('role', 'heading');
  await expect(heading).toHaveText('Alert');
  await expect(page.getByTestId('alert-direction-tab-above')).toHaveAttribute(
    'aria-label',
    'Alert when the spot price is above the threshold',
  );
  await expect(page.getByTestId('alert-direction-tab-below')).toHaveAttribute(
    'aria-label',
    'Alert when the spot price is below the threshold',
  );
  await expect(page.getByTestId('alert-threshold')).toHaveAttribute('aria-label', 'Alert threshold, spot price');
  await expect(page.getByTestId('alert-threshold')).toHaveAttribute('placeholder', 'e.g. 51.5');
  await expect(page.getByTestId('alert-threshold')).toHaveAttribute('inputmode', 'decimal');
  await expect(page.getByTestId('alert-section')).not.toContainText('%');
  await expect(page.getByTestId('alert-save')).toHaveAttribute('aria-label', 'Save the spot alert on USD/TRY');
  await expect(page.getByTestId('alert-remove')).toHaveCount(0);
  await expect(page.getByTestId('alert-note')).toHaveText(ALERT_NOTE);

  await page.getByTestId('alert-save').click();
  await expect(page.getByTestId('alert-error')).toHaveText('Enter a spot price, e.g. 51.5.');
  await page.getByTestId('alert-threshold').fill('51%');
  await page.getByTestId('alert-save').click();
  await expect(page.getByTestId('alert-error')).toHaveText('Enter a number, e.g. 51.5.');
  expect(await storedAlerts(page)).toBeNull();
});

test('a USD/TRY spot alert set from the board shows on the Alerts section once a newer file passes it, in any market', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByTestId('spot-alert-button').click();
  await setAlert(page, 'above', '51');
  await expectStatus(page, ['Not above 51.0000 since 1 Dec 2026 18:00.', 'Last checked 1 Dec 2026 18:00 at 50.8367.']);
  await expect(page.getByTestId('alert-remove')).toHaveAttribute('aria-label', 'Remove the spot alert on USD/TRY');
  expect(await storedAlerts(page)).toEqual({ alerts: [USD_SPOT_51] });

  await page.goBack();
  await expectSpotButton(page, 'Alert: above 51.0000', 'Spot alert for USD/TRY, above 51.0000');
  await expectBoardRows(page, []);

  body = laterWithUsdSpot(51.2345);
  await backgroundAndReturn(page);
  await expect(page.getByTestId('data-caption')).toContainText('07:47');
  const row: [string, string] = ['USD/TRY spot · above 51.0000 · 51.2345 at 07:45', 'USD/TRY spot, above 51.0000, 51.2345 at 07:45'];
  await expectBoardRows(page, [row]);

  // Still listed with EUR/TRY selected, whose own spot button shows no alert.
  await page.getByTestId('market-tab-EURTRY').click();
  await expect(page.getByTestId('market-tab-EURTRY')).toHaveAttribute('aria-selected', 'true');
  await expectBoardRows(page, [row]);
  await expectSpotButton(page, 'Spot alert', 'Spot alert for EUR/TRY');

  // The row opens the USD/TRY spot screen, which says when the spot moved past.
  await page.getByTestId('alert-row').click();
  await expect(page).toHaveURL(/\/spot\/USDTRY$/);
  await expectStatus(page, [
    'Above 51.0000 since 07:45 (not above from 1 Dec 2026 18:00).',
    'Went from not above to above between 1 Dec 2026 18:00 and 07:45.',
    'Last checked 07:45 at 51.2345.',
  ]);

  // Saving the same alert again keeps its state; a new threshold starts it again.
  await setAlert(page, 'above', '51');
  await expect(page.getByTestId('alert-status-line').first()).toHaveText('Above 51.0000 since 07:45 (not above from 1 Dec 2026 18:00).');
  await setAlert(page, 'above', '51.1');
  await expectStatus(page, ['Above 51.1000 since 07:45.', 'Last checked 07:45 at 51.2345.']);
});

test('spot rows come before their market\'s contract rows, markets in the file\'s order; each row opens its screen', async ({
  page,
}) => {
  await page.goto('/contract/USDTRY/USDTRYF2027');
  await setAlert(page, 'above', '30');
  await page.goto('/spot/XAUTRY');
  await setAlert(page, 'below', '5900');
  await expectStatus(page, ['Below 5,900.00 since 07:30.', 'Last checked 07:30 at 5,890.61.']);
  await page.goto('/spot/USDTRY');
  await setAlert(page, 'above', '50');
  await page.goto('/');
  await expect(page.getByTestId('market-tab-USDTRY')).toHaveAttribute('aria-selected', 'true');
  await expectBoardRows(page, [
    ['USD/TRY spot · above 50.0000 · 50.8367 at 1 Dec 2026 18:00', 'USD/TRY spot, above 50.0000, 50.8367 at 1 Dec 2026 18:00'],
    ['USDTRYF2027 · above 30.00% · 35.70% at 07:42', 'USDTRYF2027, above 30.00%, 35.70% at 07:42'],
    ['XAU/TRY spot · below 5,900.00 · 5,890.61 at 07:30', 'XAU/TRY spot, below 5,900.00, 5,890.61 at 07:30'],
  ]);
  await page.getByTestId('alert-row').nth(1).click();
  await expect(page).toHaveURL(/\/contract\/USDTRY\/USDTRYF2027$/);
  await page.goBack();
  await page.getByTestId('alert-row').nth(2).click();
  await expect(page).toHaveURL(/\/spot\/XAUTRY$/);
  await expect(page.getByText('XAU/TRY spot', { exact: true }).first()).toBeVisible();
});

test('Remove drops the spot alert and leaves the contract alerts', async ({ page }) => {
  const contract: ContractAlert = {
    kind: 'contract-yield',
    market: 'USDTRY',
    symbol: 'USDTRYF2027',
    direction: 'below',
    threshold: 30,
    state: null,
  };
  await seedAlerts(page, [contract, { ...USD_SPOT_51, threshold: 50, state: null }]);
  await expectSpotButton(page, 'Alert: above 50.0000', 'Spot alert for USD/TRY, above 50.0000');
  await expect(page.getByTestId('alert-row')).toHaveCount(1);
  await page.getByTestId('alert-row').click();
  await expect(page).toHaveURL(/\/spot\/USDTRY$/);
  await expect(page.getByTestId('alert-threshold')).toHaveValue('50');
  await page.getByTestId('alert-remove').click();
  await expect(page.getByTestId('alert-status')).toHaveCount(0);
  await expect(page.getByTestId('alert-threshold')).toHaveValue('');
  expect(await storedAlerts(page)).toMatchObject({ alerts: [{ kind: 'contract-yield', symbol: 'USDTRYF2027' }] });
  expect(((await storedAlerts(page)) as { alerts: Alert[] }).alerts).toHaveLength(1);
  await page.goBack();
  await expectBoardRows(page, []);
  await expectSpotButton(page, 'Spot alert', 'Spot alert for USD/TRY');
});

test('a spot alert and its state survive a reload, beside contract alerts saved before it', async ({ page }) => {
  const contract: ContractAlert = {
    kind: 'contract-yield',
    market: 'EURTRY',
    symbol: 'EURTRYZ2026',
    direction: 'above',
    threshold: 39,
    state: null,
  };
  await seedAlerts(page, [contract], '/spot/USDTRY');
  await setAlert(page, 'above', '51');
  body = laterWithUsdSpot(51.2345);
  await page.reload();
  const lines = [
    'Above 51.0000 since 07:45 (not above from 1 Dec 2026 18:00).',
    'Went from not above to above between 1 Dec 2026 18:00 and 07:45.',
    'Last checked 07:45 at 51.2345.',
  ];
  await expectStatus(page, lines);
  await page.reload();
  await expectStatus(page, lines);
  await expect(page.getByTestId('alert-threshold')).toHaveValue('51');
  await expect(page.getByTestId('alert-direction-tab-above')).toHaveAttribute('aria-selected', 'true');
  const stored = (await storedAlerts(page)) as { alerts: Alert[] };
  expect(stored.alerts.map((alert) => alert.kind)).toEqual(['contract-yield', 'spot-price']);
  expect(stored.alerts[0]).toMatchObject({ market: 'EURTRY', symbol: 'EURTRYZ2026', threshold: 39 });
  await page.goto('/');
  await expectBoardRows(page, [
    ['USD/TRY spot · above 51.0000 · 51.2345 at 07:45', 'USD/TRY spot, above 51.0000, 51.2345 at 07:45'],
    // EURTRYZ2026 has no updated_at, so its time is the later file's generated_at.
    ['EURTRYZ2026 · above 39.00% · 39.49% at 07:47', 'EURTRYZ2026, above 39.00%, 39.49% at 07:47'],
  ]);
});

test('a market that leaves the file keeps its spot alert; its spot screen shows it and can remove it', async ({ page }) => {
  const saved: SpotAlert = {
    kind: 'spot-price',
    market: 'GBPTRY',
    direction: 'above',
    threshold: 40,
    state: {
      side: 'past',
      sinceAt: '2026-11-28T10:20:00+03:00',
      lastCheckedAt: '2026-11-28T14:20:00+03:00',
      lastValue: 40.5,
      snapshotAt: '2026-11-28T14:21:00+03:00',
    },
  };
  await seedAlerts(page, [saved]);
  await expectBoardRows(page, []);
  expect(await storedAlerts(page)).toEqual({ alerts: [saved] });

  await page.goto('/spot/GBPTRY');
  await expect(page.getByTestId('spot-not-listed')).toContainText(MARKET_NO_LONGER_LISTED);
  await expect(page.getByTestId('alert-heading')).toHaveText('Alert');
  await expect(page.getByTestId('alert-condition')).toHaveText('Above 40.00');
  await expectStatus(page, ['Above 40.00 since 28 Nov 2026 10:20.', 'Last checked 28 Nov 2026 14:20 at 40.50.']);
  await expect(page.getByTestId('alert-threshold')).toHaveCount(0);
  await expect(page.getByTestId('alert-remove')).toHaveAttribute('aria-label', 'Remove the spot alert on GBPTRY');
  await page.getByTestId('alert-remove').click();
  await expect(page.getByTestId('alert-section')).toHaveCount(0);
  expect(await storedAlerts(page)).toEqual({ alerts: [] });
  await page.getByTestId('spot-back').click();
  await expect(page.getByTestId('spot-header')).toBeVisible();
});

test('a spot alert on a listed market is checked against the loaded file as soon as it is saved', async ({ page }) => {
  await page.goto('/spot/EURTRY');
  await setAlert(page, 'below', '55');
  await expect(page.getByTestId('alert-status-line').first()).not.toHaveText(NOT_CHECKED_YET);
  await expectStatus(page, ['Not below 55.0000 since 07:30.', 'Last checked 07:30 at 55.2720.']);
});

test.describe('with a Turkish region', () => {
  test.use({ locale: 'tr-TR' });

  test('51,5 saves 51.5 and shows as 51,5000; 51.5 can\'t be saved', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('spot-alert-button').click();
    await expect(page.getByTestId('alert-threshold')).toHaveAttribute('placeholder', 'e.g. 51,5');
    await page.getByTestId('alert-save').click();
    await expect(page.getByTestId('alert-error')).toHaveText('Enter a spot price, e.g. 51,5.');
    await page.getByTestId('alert-threshold').fill('51.5');
    await page.getByTestId('alert-save').click();
    await expect(page.getByTestId('alert-error')).toHaveText('Write decimals with “,”, e.g. 51,5.');
    expect(await storedAlerts(page)).toBeNull();

    await setAlert(page, 'below', '51,5');
    await expectStatus(page, ['Below 51,5000 since 1 Dec 2026 18:00.', 'Last checked 1 Dec 2026 18:00 at 50,8367.']);
    await expect(page.getByTestId('alert-threshold')).toHaveValue('51,5');
    expect(await storedAlerts(page)).toMatchObject({ alerts: [{ kind: 'spot-price', threshold: 51.5, direction: 'below' }] });
    await page.goBack();
    await expectSpotButton(page, 'Alert: below 51,5000', 'Spot alert for USD/TRY, below 51,5000');
    await expectBoardRows(page, [
      ['USD/TRY spot · below 51,5000 · 50,8367 at 1 Dec 2026 18:00', 'USD/TRY spot, below 51,5000, 50,8367 at 1 Dec 2026 18:00'],
    ]);
  });
});
