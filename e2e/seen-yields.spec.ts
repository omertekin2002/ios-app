/**
 * A board row shows the contract's earlier published annual yield ("was 35.12% / yr") when the yield
 * it shows now reads differently from the one the board last showed. The yields as last shown are
 * remembered under `vade.board.seen.v1`, latched once per visit (a page load here) as its baseline,
 * and saved again as each snapshot shows. Only published values are shown, never a difference.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';

import type { Page } from '@playwright/test';

import { CONTRACT_PINS_KEY } from '../src/data/market/contract-pins.ts';
import { MARKET_URL } from '../src/data/market/fetch.ts';
import { SEEN_YIELDS_KEY, seenMarketOf, type SeenMarket } from '../src/data/market/seen-yields.ts';
import { contractAccessibilityLabel } from '../src/lib/board.ts';
import { DEFAULT_SEPARATORS, setNumberSeparators } from '../src/lib/separators.ts';
import { expect, fixture, MINUTE_MS, GENERATED_AT_MS, marketOf, test } from './fixture.ts';

const usd = marketOf('USDTRY');
const [first, second] = usd.contracts;
if (first === undefined || second === undefined || first.annualizedYieldPercent === null) {
  throw new Error('The fixture needs two USD/TRY contracts, the first with a yield');
}
/** The fixture's USD/TRY yields, as the board saves them. */
const fixtureSeen = seenMarketOf(usd, fixture.generatedAt);

/** The fixture's USD/TRY yields with `changes` applied, as an earlier visit would have saved them. */
function seenWith(changes: Record<string, number>): SeenMarket {
  return { generatedAt: '2026-11-30T18:10:00+03:00', yields: { ...fixtureSeen.yields, ...changes } };
}

/** Opens the board once, then stores `entries` (and the pins) as if an earlier visit had saved them, and opens it again. */
async function seed(page: Page, stored: string, pins: string | null = null) {
  await page.goto('/');
  await expect(page.getByTestId('contract-row').first()).toBeVisible();
  await page.evaluate(
    ([seenKey, seen, pinsKey, pinned]) => {
      window.localStorage.setItem(seenKey, seen);
      if (pinned !== null) window.localStorage.setItem(pinsKey, pinned);
    },
    [SEEN_YIELDS_KEY, stored, CONTRACT_PINS_KEY, pins] as const,
  );
  await page.goto('/');
}

async function storedSeen(page: Page): Promise<unknown> {
  const text = await page.evaluate((key) => window.localStorage.getItem(key), SEEN_YIELDS_KEY);
  return text === null ? null : JSON.parse(text);
}

test('a row whose yield moved shows the earlier one, in the list and in Pinned; a new visit shows none', async ({
  page,
}) => {
  // The first row's yield moved; the second's moved by less than the row writes, so it reads the same.
  const baseline = seenWith({
    [first.symbol]: 35.12,
    [second.symbol]: (second.annualizedYieldPercent ?? 0) + 0.000001,
  });
  await seed(page, JSON.stringify({ USDTRY: baseline }), JSON.stringify({ pins: [{ market: 'USDTRY', symbol: first.symbol }] }));

  const rows = page.getByTestId('contract-row');
  await expect(rows).toHaveCount(usd.contracts.length);
  await expect(rows.first().getByTestId('contract-earlier-yield')).toHaveText('was 35.12% / yr');
  await expect(rows.first()).toContainText('35.44% / yr');
  // Exactly that row in the list, and its pinned copy.
  await expect(rows.getByTestId('contract-earlier-yield')).toHaveCount(1);
  const pinned = page.getByTestId('pinned-row');
  await expect(pinned).toHaveCount(1);
  await expect(pinned.getByTestId('contract-earlier-yield')).toHaveText('was 35.12% / yr');
  expect(await pinned.innerText()).toBe(await rows.first().innerText());

  // VoiceOver hears it after the annual yield; unmarked rows read as before.
  const marked = contractAccessibilityLabel(first, usd.priceDigits, 35.12);
  expect(marked).toMatch(/, annual yield 35\.44%, was 35\.12%, 30 days to maturity\.$/);
  await expect(rows.first()).toHaveAttribute('aria-label', marked);
  await expect(pinned).toHaveAttribute('aria-label', marked);
  await expect(rows.nth(1)).toHaveAttribute('aria-label', contractAccessibilityLabel(second, usd.priceDigits));

  // The shown yields are saved, as published.
  await expect.poll(() => storedSeen(page)).toEqual({ USDTRY: fixtureSeen });

  // A new visit with the same file: nothing moved since it was last shown.
  await page.reload();
  await expect(rows).toHaveCount(usd.contracts.length);
  await expect(rows.first()).toContainText('35.44% / yr');
  await expect(page.getByTestId('contract-earlier-yield')).toHaveCount(0);
  await expect(rows.first()).toHaveAttribute('aria-label', contractAccessibilityLabel(first, usd.priceDigits));
});

test('a newly listed contract, or one with no yield on either side, shows nothing', async ({ page }) => {
  // The baseline lacks the first contract (newly listed) and has a yield for a symbol the file
  // doesn't list; the fixture's contracts without a yield get one in the baseline.
  const yields: Record<string, number> = { ...fixtureSeen.yields, USDTRYX2099: 12 };
  delete yields[first.symbol];
  for (const contract of usd.contracts) {
    if (contract.annualizedYieldPercent === null) yields[contract.symbol] = 40;
  }
  await seed(page, JSON.stringify({ USDTRY: { generatedAt: fixture.generatedAt, yields } }));
  await expect(page.getByTestId('contract-row')).toHaveCount(usd.contracts.length);
  await expect(page.getByTestId('contract-earlier-yield')).toHaveCount(0);
});

test('a corrupt or wrong-shaped stored value never breaks the board, and the next save replaces it', async ({
  page,
}) => {
  for (const stored of ['not json', '[1,2]', JSON.stringify({ USDTRY: { generatedAt: 1, yields: 'x' } })]) {
    await seed(page, stored);
    await expect(page.getByTestId('contract-row')).toHaveCount(usd.contracts.length);
    await expect(page.getByTestId('contract-earlier-yield')).toHaveCount(0);
    await expect.poll(() => storedSeen(page)).toEqual({ USDTRY: fixtureSeen });
  }
});

test('only the markets shown are saved, each against its own baseline', async ({ page }) => {
  const eur = marketOf('EURTRY');
  const [eurFirst] = eur.contracts;
  if (eurFirst === undefined || eurFirst.annualizedYieldPercent === null) throw new Error('EUR/TRY needs a yield');
  const eurSeen = seenMarketOf(eur, fixture.generatedAt);
  await seed(
    page,
    JSON.stringify({
      USDTRY: seenWith({ [first.symbol]: 35.12 }),
      EURTRY: { generatedAt: fixture.generatedAt, yields: { ...eurSeen.yields, [eurFirst.symbol]: 1.5 } },
    }),
  );
  await expect(page.getByTestId('contract-earlier-yield')).toHaveCount(1);
  // EUR/TRY hasn't been shown: its entry is untouched.
  await expect.poll(async () => ((await storedSeen(page)) as Record<string, unknown>)['USDTRY']).toEqual(fixtureSeen);
  expect(((await storedSeen(page)) as Record<string, SeenMarket>)['EURTRY']?.yields[eurFirst.symbol]).toBe(1.5);
  expect(Object.keys((await storedSeen(page)) as object).sort()).toEqual(['EURTRY', 'USDTRY']);

  // Shown now: compared against its own stored entry, then saved.
  await page.getByTestId('market-tab-EURTRY').click();
  await expect(page.getByTestId('contract-row')).toHaveCount(eur.contracts.length);
  await expect(page.getByTestId('contract-row').first().getByTestId('contract-earlier-yield')).toHaveText(
    'was 1.50% / yr',
  );
  await expect.poll(async () => ((await storedSeen(page)) as Record<string, unknown>)['EURTRY']).toEqual(eurSeen);

  // Back to USD/TRY in the same visit: still compared against this visit's baseline.
  await page.getByTestId('market-tab-USDTRY').click();
  await expect(page.getByTestId('contract-row').first().getByTestId('contract-earlier-yield')).toHaveText(
    'was 35.12% / yr',
  );
});

test.describe('a refresh during the visit', () => {
  // The file the app saved last time is half an hour older than the one the refresh brings.
  test.use({ now: GENERATED_AT_MS + 40 * MINUTE_MS });

  test('is compared against the visit’s baseline, not against the cached file shown a moment earlier', async ({
    page,
  }) => {
    const raw = JSON.parse(
      readFileSync(path.join(__dirname, '..', 'src', 'data', 'market', 'fixtures', 'market.v4.json'), 'utf8'),
    ) as { generated_at: string; markets: Record<string, { contracts: Array<Record<string, unknown>> }> };
    const older = new Date(GENERATED_AT_MS - 30 * MINUTE_MS).toISOString();
    raw.generated_at = older;
    const olderFirst = raw.markets['USDTRY']?.contracts[0];
    if (olderFirst === undefined) throw new Error('The fixture has no USD/TRY contracts');
    olderFirst['annualized_yield_percent'] = 35.2;
    const olderBody = JSON.stringify(raw);

    // The first visit sees the older file (35.20%) and caches it.
    await page.route(MARKET_URL, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: olderBody }),
    );
    await page.goto('/');
    await expect(page.getByTestId('contract-row').first()).toContainText('35.20% / yr');
    await expect.poll(async () => ((await storedSeen(page)) as Record<string, SeenMarket> | null)?.['USDTRY']?.yields[first.symbol]).toBe(35.2);
    // As if a visit before that had seen 30.00%.
    await page.evaluate(
      ([key, stored]) => window.localStorage.setItem(key, stored),
      [SEEN_YIELDS_KEY, JSON.stringify({ USDTRY: seenWith({ [first.symbol]: 30 }) })] as const,
    );

    // The next visit opens on the cached file while the refresh is held back.
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.unroute(MARKET_URL);
    await page.route(MARKET_URL, async (route) => {
      await held;
      await route.fallback();
    });
    await page.reload();
    const row = page.getByTestId('contract-row').first();
    await expect(row).toContainText('35.20% / yr');
    await expect(row.getByTestId('contract-earlier-yield')).toHaveText('was 30.00% / yr');
    // The cached file shown is saved straight away.
    await expect.poll(async () => ((await storedSeen(page)) as Record<string, SeenMarket>)['USDTRY']?.yields[first.symbol]).toBe(35.2);

    // The newer file arrives: still against 30.00%, not the 35.20% shown a moment ago.
    release();
    await expect(row).toContainText('35.44% / yr');
    await expect(row.getByTestId('contract-earlier-yield')).toHaveText('was 30.00% / yr');
    await expect.poll(() => storedSeen(page)).toEqual({ USDTRY: fixtureSeen });
  });
});

test('a refresh that lands while a contract screen covers the board is saved only once the board shows it', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByTestId('contract-row').first()).toContainText('35.44% / yr');
  await expect.poll(() => storedSeen(page)).toEqual({ USDTRY: fixtureSeen });

  // A newer file, five minutes later, with the first contract's yield moved.
  const raw = JSON.parse(
    readFileSync(path.join(__dirname, '..', 'src', 'data', 'market', 'fixtures', 'market.v4.json'), 'utf8'),
  ) as { generated_at: string; markets: Record<string, { contracts: Array<Record<string, unknown>> }> };
  raw.generated_at = new Date(GENERATED_AT_MS + 5 * MINUTE_MS).toISOString();
  const newerFirst = raw.markets['USDTRY']?.contracts[0];
  if (newerFirst === undefined) throw new Error('The fixture has no USD/TRY contracts');
  newerFirst['annualized_yield_percent'] = 36;
  const newerBody = JSON.stringify(raw);
  await page.route(MARKET_URL, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: newerBody }),
  );

  // On the contract's screen, the app goes to the background and comes back: the file refreshes.
  await page.getByTestId('contract-row').first().click();
  await expect(page).toHaveURL(new RegExp(`/contract/USDTRY/${first.symbol}$`));
  for (const state of ['hidden', 'visible']) {
    await page.evaluate((visibility) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
      document.dispatchEvent(new Event('visibilitychange'));
    }, state);
  }
  await expect(page.getByText('36.00%', { exact: true }).first()).toBeVisible();
  // The board underneath hasn't been seen with it, so nothing is saved yet.
  await page.waitForTimeout(300);
  expect(await storedSeen(page)).toEqual({ USDTRY: fixtureSeen });

  // Back on the board: the yield it last showed is the baseline, and the newer one is saved.
  await page.goBack();
  const row = page.getByTestId('contract-row').first();
  await expect(row).toContainText('36.00% / yr');
  await expect(row.getByTestId('contract-earlier-yield')).toHaveText('was 35.44% / yr');
  await expect
    .poll(async () => ((await storedSeen(page)) as Record<string, SeenMarket>)['USDTRY']?.yields[first.symbol])
    .toBe(36);
});

test('a refresh that finishes while the app is in the background is saved only once it is seen', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('contract-row').first()).toContainText('35.44% / yr');
  await expect.poll(() => storedSeen(page)).toEqual({ USDTRY: fixtureSeen });

  // The next launch's refresh, held back, brings a newer file with the first contract's yield moved.
  const raw = JSON.parse(
    readFileSync(path.join(__dirname, '..', 'src', 'data', 'market', 'fixtures', 'market.v4.json'), 'utf8'),
  ) as { generated_at: string; markets: Record<string, { contracts: Array<Record<string, unknown>> }> };
  raw.generated_at = new Date(GENERATED_AT_MS + 5 * MINUTE_MS).toISOString();
  const newerFirst = raw.markets['USDTRY']?.contracts[0];
  if (newerFirst === undefined) throw new Error('The fixture has no USD/TRY contracts');
  newerFirst['annualized_yield_percent'] = 36;
  const newerBody = JSON.stringify(raw);
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(MARKET_URL, async (route) => {
    await held;
    await route.fulfill({ status: 200, contentType: 'application/json', body: newerBody });
  });
  await page.reload();
  const row = page.getByTestId('contract-row').first();
  await expect(row).toContainText('35.44% / yr');

  // Into the background, then the refresh finishes: nobody saw it.
  const setVisibility = (visibility: string) =>
    page.evaluate((state) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
      document.dispatchEvent(new Event('visibilitychange'));
    }, visibility);
  await setVisibility('hidden');
  release();
  await expect(row).toContainText('36.00% / yr');
  await page.waitForTimeout(300);
  expect(await storedSeen(page)).toEqual({ USDTRY: fixtureSeen });

  // Back: a new visit, whose baseline is what was last seen.
  await setVisibility('visible');
  await expect(row.getByTestId('contract-earlier-yield')).toHaveText('was 35.44% / yr');
  await expect
    .poll(async () => ((await storedSeen(page)) as Record<string, SeenMarket>)['USDTRY']?.yields[first.symbol])
    .toBe(36);
});

test.describe('in Turkish', () => {
  test.use({ locale: 'tr-TR' });

  test('the earlier yield uses the device’s separators', async ({ page }) => {
    await seed(page, JSON.stringify({ USDTRY: seenWith({ [first.symbol]: 35.12 }) }));
    const row = page.getByTestId('contract-row').first();
    await expect(row).toContainText('35,44% / yr');
    await expect(row.getByTestId('contract-earlier-yield')).toHaveText('was 35,12% / yr');
    setNumberSeparators({ decimal: ',', grouping: '.' });
    let label: string;
    try {
      label = contractAccessibilityLabel(first, usd.priceDigits, 35.12);
    } finally {
      setNumberSeparators(DEFAULT_SEPARATORS);
    }
    expect(label).toMatch(/, annual yield 35,44%, was 35,12%, /);
    await expect(row).toHaveAttribute('aria-label', label);
  });
});
