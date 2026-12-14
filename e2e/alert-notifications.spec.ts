/**
 * The alerts' "Notify me" switch: shown in the Alert section of contract and spot screens, off until
 * turned on, asking for permission only when turned on, and posting one local notification when a
 * refresh moves a saved alert past its threshold; clicking that notification opens the alert's
 * screen. The browser's `Notification` API is replaced with a stub (`page.addInitScript`) that
 * records permission requests and posted notifications and can click one (calling its `onclick`, as
 * the browser does); the web build's `vade-native` serves notifications through it. Expected texts are written out: the
 * fixture's USDTRYF2027 yield is 35.69711% (no `updated_at`), in a file generated 2026-12-02 07:42.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';

import type { Page } from '@playwright/test';

import { ALERT_NOTIFY_KEY } from '../src/data/market/alert-notify.ts';
import { ALERTS_KEY, type Alert, type ContractAlert, type SpotAlert } from '../src/data/market/alerts.ts';
import { MARKET_URL } from '../src/data/market/fetch.ts';
import { NOTIFY_DENIED, NOTIFY_NOTE } from '../src/lib/alert-notifications.ts';
import { NO_LONGER_LISTED } from '../src/lib/contract-detail.ts';
import { expect, test } from './fixture.ts';

type RawContract = { symbol: string; annualized_yield_percent: number | null };
type RawSpot = { last: number; updated_at: string | null };
type RawMarket = { contracts: RawContract[]; spot: RawSpot };
type RawSnapshot = { generated_at: string; markets: Record<string, RawMarket> };

const RAW = JSON.parse(
  readFileSync(path.join(__dirname, '..', 'src', 'data', 'market', 'fixtures', 'market.v4.json'), 'utf8'),
) as RawSnapshot;
const FIRST = JSON.stringify(RAW);

/** A newer snapshot (generated at 07:47) with USDTRYF2027's annual yield at `value`. */
function laterWith(value: number): string {
  const usd = RAW.markets.USDTRY as RawMarket;
  const contracts = usd.contracts.map((contract) =>
    contract.symbol === 'USDTRYF2027' ? { ...contract, annualized_yield_percent: value } : contract,
  );
  return JSON.stringify({ ...RAW, generated_at: '2026-12-02T07:47:47+03:00', markets: { ...RAW.markets, USDTRY: { ...usd, contracts } } });
}

/** A newer snapshot (generated at 07:52) that no longer lists USDTRYF2027. */
function laterWithoutF2027(): string {
  const usd = RAW.markets.USDTRY as RawMarket;
  const contracts = usd.contracts.filter((contract) => contract.symbol !== 'USDTRYF2027');
  return JSON.stringify({ ...RAW, generated_at: '2026-12-02T07:52:47+03:00', markets: { ...RAW.markets, USDTRY: { ...usd, contracts } } });
}

/** A newer snapshot (generated at 07:47) with USD/TRY's spot at `last`, published at 07:45. */
function laterWithUsdSpot(last: number): string {
  const usd = RAW.markets.USDTRY as RawMarket;
  return JSON.stringify({
    ...RAW,
    generated_at: '2026-12-02T07:47:47+03:00',
    markets: { ...RAW.markets, USDTRY: { ...usd, spot: { ...usd.spot, last, updated_at: '2026-12-02T07:45:00+03:00' } } },
  });
}

/** Saved by an earlier session: above 36%, last seen not past at 35.69711% in the fixture. */
const F2027_ABOVE_36: ContractAlert = {
  kind: 'contract-yield',
  market: 'USDTRY',
  symbol: 'USDTRYF2027',
  direction: 'above',
  threshold: 36,
  state: {
    side: 'notPast',
    sinceAt: '2026-12-02T07:42:47+03:00',
    lastCheckedAt: '2026-12-02T07:42:47+03:00',
    lastValue: 35.69711029197755,
    snapshotAt: '2026-12-02T07:42:47+03:00',
  },
};

/** Saved by an earlier session: USD/TRY spot above 51, last seen not past at 50.83667 in the fixture. */
const USD_SPOT_ABOVE_51: SpotAlert = {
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

type Posted = { title: string; body: string | undefined; tag: string | undefined };
type Recorded = { requests: number; posted: Posted[] };

/** What the stubbed `Notification` starts as, and what `requestPermission` answers. */
type Stub = {
  permission: 'default' | 'granted' | 'denied';
  answer: 'granted' | 'denied';
  /** Keep the prompt open until the test calls `window.__notifications.release()`. */
  held?: boolean;
};

async function stubNotifications(page: Page, stub: Stub) {
  await page.addInitScript((initial: Stub) => {
    // The answer outlives a reload, as the system's does across relaunches.
    const KEY = 'stub.notification.permission';
    type Clickable = { onclick: ((event: unknown) => void) | null; closed: boolean };
    const record = {
      requests: 0,
      posted: [] as Posted[],
      instances: [] as Clickable[],
      permission: window.sessionStorage.getItem(KEY) ?? (initial.permission as string),
      release: () => undefined as void,
      /** Clicks the `index`th posted notification, as the browser does: its `onclick` with an event. */
      click: (index: number) => {
        const notification = record.instances[index];
        if (notification === undefined) throw new Error(`No notification ${index}`);
        notification.onclick?.({ preventDefault: () => undefined, target: notification });
        return notification.closed;
      },
    };
    (window as unknown as { __notifications: typeof record }).__notifications = record;
    class StubNotification {
      static get permission() {
        return record.permission;
      }
      static async requestPermission() {
        record.requests += 1;
        if (initial.held === true) await new Promise<void>((resolve) => (record.release = resolve));
        // A browser (and iOS) asks only once; afterwards it answers with the earlier choice.
        if (record.permission === 'default') {
          record.permission = initial.answer;
          window.sessionStorage.setItem(KEY, record.permission);
        }
        return record.permission;
      }
      onclick: ((event: unknown) => void) | null = null;
      closed = false;
      constructor(title: string, options?: { body?: string; tag?: string }) {
        record.posted.push({ title, body: options?.body, tag: options?.tag });
        record.instances.push(this);
      }
      close() {
        this.closed = true;
      }
    }
    Object.defineProperty(window, 'Notification', { configurable: true, writable: true, value: StubNotification });
  }, stub);
}

async function recorded(page: Page): Promise<Recorded> {
  return page.evaluate(() => {
    const { requests, posted } = (window as unknown as { __notifications: Recorded }).__notifications;
    return { requests, posted: [...posted] };
  });
}

let body = FIRST;
let marketRequests = 0;

test.beforeEach(async ({ page, feed }) => {
  void feed;
  body = FIRST;
  marketRequests = 0;
  // Registered after the shared fixture's route, so it answers MARKET_URL first.
  await page.route(MARKET_URL, (route) => {
    marketRequests += 1;
    return route.fulfill({ status: 200, contentType: 'application/json', body });
  });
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

/** Refreshes and waits until the market was requested again and the alert's state is saved as `side`. */
async function refreshUntil(page: Page, side: 'past' | 'notPast') {
  const before = marketRequests;
  await backgroundAndReturn(page);
  await expect.poll(() => marketRequests).toBeGreaterThan(before);
  await expect
    .poll(async () => {
      const text = await page.evaluate((key) => window.localStorage.getItem(key), ALERTS_KEY);
      return text === null ? null : (JSON.parse(text) as { alerts: ContractAlert[] }).alerts[0]?.state?.side;
    })
    .toBe(side);
}

/** Clicks the `index`th posted notification; resolves whether the app closed it. */
async function clickNotification(page: Page, index: number): Promise<boolean> {
  return page.evaluate((at) => (window as unknown as { __notifications: { click(index: number): boolean } }).__notifications.click(at), index);
}

/** Stores the alerts (and the switch, when given), as if an earlier session had saved them, then opens `url`. */
async function seed(page: Page, notify: boolean | null, url = '/', alerts: Alert[] = [F2027_ABOVE_36]) {
  await page.goto('/');
  await page.evaluate(
    ([alertsKey, alerts, notifyKey, on]) => {
      window.localStorage.setItem(alertsKey, alerts);
      if (on !== null) window.localStorage.setItem(notifyKey, JSON.stringify({ notify: on }));
    },
    [ALERTS_KEY, JSON.stringify({ alerts }), ALERT_NOTIFY_KEY, notify] as const,
  );
  await page.goto(url);
}

function notifySwitch(page: Page) {
  return page.getByRole('switch', { name: 'Notify me' });
}

async function storedNotify(page: Page): Promise<string | null> {
  return page.evaluate((key) => window.localStorage.getItem(key), ALERT_NOTIFY_KEY);
}

test('the switch shows, off, on a contract screen and on a spot screen, without asking for permission', async ({ page }) => {
  await stubNotifications(page, { permission: 'default', answer: 'granted' });
  await page.goto('/contract/USDTRY/USDTRYZ2026');
  await expect(notifySwitch(page)).toBeVisible();
  await expect(notifySwitch(page)).not.toBeChecked();
  await expect(page.getByTestId('alert-notify-note')).toHaveText(NOTIFY_NOTE);
  await expect(page.getByTestId('alert-notify-denied')).toHaveCount(0);

  await page.goto('/spot/USDTRY');
  const screen = page.getByTestId('spot-detail');
  await expect(screen.getByRole('switch', { name: 'Notify me' })).toBeVisible();
  await expect(screen.getByRole('switch', { name: 'Notify me' })).not.toBeChecked();
  await expect(screen.getByTestId('alert-notify-note')).toHaveText(NOTIFY_NOTE);

  expect((await recorded(page)).requests).toBe(0);
  expect(await storedNotify(page)).toBeNull();
});

test('turning the switch on asks for permission once and is remembered', async ({ page }) => {
  await stubNotifications(page, { permission: 'default', answer: 'granted' });
  await page.goto('/contract/USDTRY/USDTRYZ2026');
  await notifySwitch(page).click();
  await expect(notifySwitch(page)).toBeChecked();
  expect((await recorded(page)).requests).toBe(1);
  await expect.poll(() => storedNotify(page)).toBe('{"notify":true}');

  // Off and on again: already allowed, so no second request.
  await notifySwitch(page).click();
  await expect(notifySwitch(page)).not.toBeChecked();
  await expect.poll(() => storedNotify(page)).toBe('{"notify":false}');
  await notifySwitch(page).click();
  await expect(notifySwitch(page)).toBeChecked();
  expect((await recorded(page)).requests).toBe(1);

  // The same switch on the spot screen, and still on after a relaunch.
  await page.goto('/spot/USDTRY');
  await expect(page.getByTestId('spot-detail').getByRole('switch', { name: 'Notify me' })).toBeChecked();
  expect((await recorded(page)).requests).toBe(0);
});

test('a refresh that moves a saved alert past its threshold posts one notification; the same file again posts none', async ({ page }) => {
  await stubNotifications(page, { permission: 'granted', answer: 'granted' });
  await seed(page, true);
  await expect(page.getByTestId('contract-row').first()).toBeVisible();
  expect((await recorded(page)).posted).toEqual([]);

  body = laterWith(36.25);
  await refreshUntil(page, 'past');
  await expect.poll(async () => (await recorded(page)).posted).toEqual([
    {
      title: 'USDTRYF2027 annual yield above 36.00%',
      body: '36.25% in the 07:47 futuresyield data.',
      tag: 'vade.alert:contract:USDTRY:USDTRYF2027:2026-12-02T07:47:47+03:00',
    },
  ]);

  // The same file again: nothing new to check, so nothing posted.
  const before = marketRequests;
  await backgroundAndReturn(page);
  await expect.poll(() => marketRequests).toBeGreaterThan(before);
  await page.waitForTimeout(500);
  expect((await recorded(page)).posted).toHaveLength(1);
  expect((await recorded(page)).requests).toBe(0);
});

test('with the switch off, a crossing posts nothing and nothing asks for permission', async ({ page }) => {
  await stubNotifications(page, { permission: 'granted', answer: 'granted' });
  await seed(page, null);
  await expect(page.getByTestId('contract-row').first()).toBeVisible();
  body = laterWith(36.25);
  await refreshUntil(page, 'past');
  await expect(page.getByTestId('alert-row')).toHaveCount(1);
  await page.waitForTimeout(500);
  expect(await recorded(page)).toEqual({ requests: 0, posted: [] });
});

test('with the switch on but permission not granted, a crossing posts nothing and the app never prompts', async ({ page }) => {
  await stubNotifications(page, { permission: 'default', answer: 'granted' });
  await seed(page, true);
  await expect(page.getByTestId('contract-row').first()).toBeVisible();
  body = laterWith(36.25);
  await refreshUntil(page, 'past');
  await page.waitForTimeout(500);
  expect(await recorded(page)).toEqual({ requests: 0, posted: [] });
  // The switch shows off until the user turns it on (and allows it).
  await page.goto('/contract/USDTRY/USDTRYF2027');
  await expect(notifySwitch(page)).not.toBeChecked();
});

test('turning the switch off while the permission prompt is open keeps it off once the prompt is answered', async ({ page }) => {
  await stubNotifications(page, { permission: 'default', answer: 'granted', held: true });
  await page.goto('/contract/USDTRY/USDTRYZ2026');
  await notifySwitch(page).click();
  await expect(notifySwitch(page)).toBeChecked();
  await expect.poll(async () => (await recorded(page)).requests).toBe(1);
  await notifySwitch(page).click();
  await expect(notifySwitch(page)).not.toBeChecked();
  // The user allows notifications in the still-open prompt: the later "off" stands.
  await page.evaluate(() => (window as unknown as { __notifications: { release(): void } }).__notifications.release());
  await page.waitForTimeout(300);
  await expect(notifySwitch(page)).not.toBeChecked();
  expect(await storedNotify(page)).toBe('{"notify":false}');
  // Turning it on now doesn't ask again: the system already allowed it.
  await notifySwitch(page).click();
  await expect(notifySwitch(page)).toBeChecked();
  expect((await recorded(page)).requests).toBe(1);
});

test('a denied permission leaves the switch off and points to Settings', async ({ page }) => {
  await stubNotifications(page, { permission: 'default', answer: 'denied' });
  await page.goto('/contract/USDTRY/USDTRYZ2026');
  await notifySwitch(page).click();
  await expect(page.getByTestId('alert-notify-denied')).toHaveText(NOTIFY_DENIED);
  await expect(notifySwitch(page)).not.toBeChecked();
  expect((await recorded(page)).requests).toBe(1);
  await expect.poll(() => storedNotify(page)).toBe('{"notify":false}');

  // Trying again doesn't ask again: the system already answered.
  await notifySwitch(page).click();
  await expect(notifySwitch(page)).not.toBeChecked();
  await expect(page.getByTestId('alert-notify-denied')).toHaveText(NOTIFY_DENIED);
  expect((await recorded(page)).requests).toBe(1);
});

test('clicking a contract alert\'s notification opens that contract\'s screen with its alert', async ({ page }) => {
  await stubNotifications(page, { permission: 'granted', answer: 'granted' });
  await seed(page, true);
  await expect(page.getByTestId('contract-row').first()).toBeVisible();
  body = laterWith(36.25);
  await refreshUntil(page, 'past');
  await expect.poll(async () => (await recorded(page)).posted).toHaveLength(1);
  await expect(page).toHaveURL(/\/$/);

  expect(await clickNotification(page, 0)).toBe(true);
  await expect(page).toHaveURL(/\/contract\/USDTRY\/USDTRYF2027$/);
  const screen = page.getByTestId('contract-detail');
  await expect(screen).toBeVisible();
  // The Alert section says what Vade saw and when.
  await expect(screen.getByTestId('alert-threshold')).toHaveValue('36');
  await expect(screen.getByTestId('alert-status-line').first()).toHaveText('Above 36.00% since 07:47 (not above from 07:42).');
});

test('clicking a spot alert\'s notification opens the spot screen, over the screen that was open', async ({ page }) => {
  await stubNotifications(page, { permission: 'granted', answer: 'granted' });
  await seed(page, true, '/contract/USDTRY/USDTRYZ2026', [USD_SPOT_ABOVE_51]);
  await expect(page.getByTestId('contract-detail')).toBeVisible();
  body = laterWithUsdSpot(51.2);
  await refreshUntil(page, 'past');
  await expect.poll(async () => (await recorded(page)).posted.map((posted) => posted.title)).toEqual([
    'USD/TRY spot above 51.0000',
  ]);

  await clickNotification(page, 0);
  await expect(page).toHaveURL(/\/spot\/USDTRY$/);
  const screen = page.getByTestId('spot-detail');
  await expect(screen).toBeVisible();
  await expect(screen.getByTestId('alert-status-line').first()).toContainText('Above 51.0000 since');
  // Back leads to the contract screen that was open.
  await page.goBack();
  await expect(page).toHaveURL(/\/contract\/USDTRY\/USDTRYZ2026$/);
});

test('clicking the notification of a contract the file no longer lists opens its "no longer listed" screen with the alert', async ({ page }) => {
  await stubNotifications(page, { permission: 'granted', answer: 'granted' });
  await seed(page, true);
  await expect(page.getByTestId('contract-row').first()).toBeVisible();
  body = laterWith(36.25);
  await refreshUntil(page, 'past');
  await expect.poll(async () => (await recorded(page)).posted).toHaveLength(1);

  // A later file drops the contract before the notification is clicked.
  body = laterWithoutF2027();
  const before = marketRequests;
  await backgroundAndReturn(page);
  await expect.poll(() => marketRequests).toBeGreaterThan(before);
  await expect(page.getByTestId('contract-row').filter({ hasText: 'USDTRYF2027' })).toHaveCount(0);

  await clickNotification(page, 0);
  await expect(page).toHaveURL(/\/contract\/USDTRY\/USDTRYF2027$/);
  await expect(page.getByTestId('contract-not-listed')).toContainText(NO_LONGER_LISTED);
  await expect(page.getByTestId('alert-condition')).toHaveText('Above 36.00%');
  await expect(page.getByTestId('alert-remove')).toBeVisible();
});
