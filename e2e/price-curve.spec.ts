import { readFileSync } from 'node:fs';
import path from 'node:path';

import type { Page } from '@playwright/test';

import { CURVE_PREFERENCE_KEY } from '../src/data/market/curve-preference.ts';
import { MARKET_URL } from '../src/data/market/fetch.ts';
import { CURVE_READOUT_HINT, curveAccessibilityLabel, curvePointsOf } from '../src/lib/curve.ts';
import { formatPrice } from '../src/lib/format.ts';
import {
  NOT_ENOUGH_PRICED_CONTRACTS,
  priceCurveAccessibilityLabel,
  priceCurvePointsOf,
  priceCurveReadoutOf,
} from '../src/lib/price-curve.ts';
import { expect, marketOf, test } from './fixture.ts';

/** Switches the board's chart to the price curve. */
async function showPrice(page: Page) {
  await page.getByTestId('curve-tab-price').click();
  await expect(page.getByTestId('curve-tab-price')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('curve-tab-yield')).toHaveAttribute('aria-selected', 'false');
}

/** Selects `key` on the market switcher. */
async function showMarket(page: Page, key: string) {
  await page.getByTestId(`market-tab-${key}`).click();
  await expect(page.getByTestId(`market-tab-${key}`)).toHaveAttribute('aria-selected', 'true');
}

/** The page position of every drawn price curve point, in the curve's order. */
async function pointPositions(page: Page): Promise<Array<{ x: number; y: number }>> {
  await expect(page.getByTestId('price-curve-point').first()).toBeAttached();
  const box = await page.getByTestId('price-curve-svg').boundingBox();
  if (box === null) throw new Error('The price curve is not on screen');
  const points = page.getByTestId('price-curve-point');
  const count = await points.count();
  const positions: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < count; i += 1) {
    const cx = Number(await points.nth(i).getAttribute('cx'));
    const cy = Number(await points.nth(i).getAttribute('cy'));
    positions.push({ x: box.x + cx, y: box.y + cy });
  }
  return positions;
}

/** The read-out text and label for `key`'s price curve point at `index` (in the curve's order). */
function readoutFor(key: string, index: number) {
  const market = marketOf(key);
  const point = priceCurvePointsOf(market)[index];
  if (point === undefined) throw new Error(`${key} has no price curve point ${index}`);
  return { point, ...priceCurveReadoutOf(market, point) };
}

test('opens on the yield curve, drawn as before, with Yield selected', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('curve-tab-yield')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('curve-tab-price')).toHaveAttribute('aria-selected', 'false');
  const usd = marketOf('USDTRY');
  await expect(page.getByTestId('yield-curve')).toHaveAttribute(
    'aria-label',
    curveAccessibilityLabel(usd, curvePointsOf(usd)),
  );
  await expect(page.getByTestId('yield-curve-point')).toHaveCount(curvePointsOf(usd).length);
  await expect(page.getByTestId('price-curve')).toHaveCount(0);
});

// One point per available contract with a published last price in the committed fixture.
const POINTS = { USDTRY: 16, EURTRY: 4, XAUTRY: 3 } as const;

for (const [key, count] of Object.entries(POINTS)) {
  test(`draws ${count} price curve points and the spot line for ${key}`, async ({ page }) => {
    await page.goto('/');
    await showMarket(page, key);
    await showPrice(page);
    const market = marketOf(key);

    await expect(page.getByTestId('yield-curve')).toHaveCount(0);
    await expect(page.getByTestId('price-curve')).toHaveAttribute(
      'aria-label',
      priceCurveAccessibilityLabel(market, priceCurvePointsOf(market)),
    );
    await expect(page.getByTestId('price-curve-point')).toHaveCount(count);
    // The path is "M x y L x y …": one command per point.
    await expect(page.getByTestId('price-curve-line')).toHaveAttribute(
      'd',
      new RegExp(`^M[^ML]+(?: L[^ML]+){${count - 1}}$`),
    );

    const spotText = `Spot ${formatPrice(market.spot.last, market.priceDigits)}`;
    await expect(page.getByTestId('price-curve-spot-label')).toHaveText(spotText);
    const spot = page.getByTestId('price-curve-spot');
    await expect(spot).toHaveAttribute('stroke-dasharray', /4/);
    // The spot line sits inside the chart.
    const spotY = Number(await spot.getAttribute('y1'));
    const svg = (await page.getByTestId('price-curve-svg').boundingBox())!;
    expect(spotY).toBeGreaterThan(0);
    expect(spotY).toBeLessThan(svg.height);

    // The y labels are the lowest and highest published price, with price_digits.
    const prices = priceCurvePointsOf(market).map((point) => point.price);
    const svgText = page.getByTestId('price-curve-svg');
    await expect(svgText).toContainText(formatPrice(Math.max(...prices), market.priceDigits));
    await expect(svgText).toContainText(formatPrice(Math.min(...prices), market.priceDigits));
  });
}

test('tap and drag read a contract on the price curve; tapping the read-out opens it', async ({ page }) => {
  await page.goto('/');
  await showPrice(page);
  await expect(page.getByTestId('curve-readout-hint')).toHaveText(CURVE_READOUT_HINT);

  const positions = await pointPositions(page);
  const first = readoutFor('USDTRY', 0);
  expect(first.text).toBe('USDTRYZ2026 · 52.1200 · 30 days');
  await page.mouse.click(positions[0]!.x, positions[0]!.y);
  await expect(page.getByTestId('curve-readout')).toHaveText(first.text);
  await expect(page.getByTestId('curve-readout')).toHaveAttribute('aria-label', first.accessibilityLabel);
  await expect(page.getByTestId('price-curve-selected')).toHaveCount(1);

  // Tapping the selected point again clears it.
  await page.mouse.click(positions[0]!.x, positions[0]!.y);
  await expect(page.getByTestId('curve-readout-hint')).toHaveText(CURVE_READOUT_HINT);
  await expect(page.getByTestId('price-curve-selected')).toHaveCount(0);

  // A horizontal drag scrubs to the last contract.
  const last = positions[positions.length - 1]!;
  await page.mouse.move(positions[0]!.x, positions[0]!.y);
  await page.mouse.down();
  await page.mouse.move(positions[1]!.x, positions[0]!.y, { steps: 5 });
  await expect(page.getByTestId('curve-readout')).toHaveText(readoutFor('USDTRY', 1).text);
  await page.mouse.move(last.x + 40, positions[0]!.y, { steps: 10 });
  await page.mouse.up();
  const lastReadout = readoutFor('USDTRY', positions.length - 1);
  await expect(page.getByTestId('curve-readout')).toHaveText(lastReadout.text);

  // A mostly vertical drag leaves the selection as it was.
  const box = (await page.getByTestId('price-curve-svg').boundingBox())!;
  await page.mouse.move(positions[4]!.x, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(positions[4]!.x + 15, box.y + box.height - 10, { steps: 10 });
  await page.mouse.up();
  await expect(page.getByTestId('curve-readout')).toHaveText(lastReadout.text);

  await page.getByTestId('curve-readout').click();
  await expect(page).toHaveURL(new RegExp(`/contract/USDTRY/${lastReadout.point.symbol}$`));
  await expect(page.getByTestId('detail-value-last')).toHaveText(
    formatPrice(lastReadout.point.price, marketOf('USDTRY').priceDigits),
  );
});

test('XAU/TRY reads its price with two digits and grouping', async ({ page }) => {
  await page.goto('/');
  await showMarket(page, 'XAUTRY');
  await showPrice(page);
  const positions = await pointPositions(page);
  await page.mouse.click(positions[2]!.x, positions[2]!.y);
  await expect(page.getByTestId('curve-readout')).toHaveText('XAUTRYJ2027 · 6,875.00 · 150 days');
});

test('switching Yield/Price or market clears the selection', async ({ page }) => {
  await page.goto('/');
  await showPrice(page);
  let positions = await pointPositions(page);
  await page.mouse.click(positions[1]!.x, positions[1]!.y);
  await expect(page.getByTestId('curve-readout')).toHaveText(readoutFor('USDTRY', 1).text);

  await page.getByTestId('curve-tab-yield').click();
  await expect(page.getByTestId('yield-curve-svg')).toBeVisible();
  await expect(page.getByTestId('curve-readout-hint')).toHaveText(CURVE_READOUT_HINT);

  await showPrice(page);
  await expect(page.getByTestId('curve-readout-hint')).toHaveText(CURVE_READOUT_HINT);
  await expect(page.getByTestId('price-curve-selected')).toHaveCount(0);

  positions = await pointPositions(page);
  await page.mouse.click(positions[2]!.x, positions[2]!.y);
  await expect(page.getByTestId('curve-readout')).toHaveText(readoutFor('USDTRY', 2).text);
  await showMarket(page, 'EURTRY');
  await expect(page.getByTestId('curve-tab-price')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('curve-readout-hint')).toHaveText(CURVE_READOUT_HINT);
  await expect(page.getByTestId('price-curve-point')).toHaveCount(POINTS.EURTRY);
});

test('the choice survives a relaunch and is stored under its own key', async ({ page }) => {
  await page.goto('/');
  await showPrice(page);
  await expect
    .poll(() => page.evaluate((key) => window.localStorage.getItem(key), CURVE_PREFERENCE_KEY))
    .toBe('{"curve":"price"}');

  await page.reload();
  await expect(page.getByTestId('curve-tab-price')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('price-curve-point')).toHaveCount(POINTS.USDTRY);

  await page.getByTestId('curve-tab-yield').click();
  await page.reload();
  await expect(page.getByTestId('curve-tab-yield')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('yield-curve-point')).toHaveCount(curvePointsOf(marketOf('USDTRY')).length);
});

test('a corrupt stored choice opens on the yield curve', async ({ page }) => {
  await page.goto('/');
  await page.evaluate((key) => window.localStorage.setItem(key, '{"curve":"spot"'), CURVE_PREFERENCE_KEY);
  await page.reload();
  await expect(page.getByTestId('curve-tab-yield')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('yield-curve-point')).toHaveCount(curvePointsOf(marketOf('USDTRY')).length);
});

test.describe('with few priced contracts', () => {
  type RawContract = { symbol: string; last: number | null };
  type RawMarket = { contracts: RawContract[] };
  const raw = JSON.parse(
    readFileSync(path.join(__dirname, '..', 'src', 'data', 'market', 'fixtures', 'market.v4.json'), 'utf8'),
  ) as { markets: Record<string, RawMarket> };
  const xau = raw.markets.XAUTRY as RawMarket;

  /** The fixture with only XAU/TRY's first `keep` contracts priced. */
  function pricedXau(keep: number): string {
    const contracts = xau.contracts.map((contract, i) => (i < keep ? contract : { ...contract, last: null }));
    return JSON.stringify({ ...raw, markets: { ...raw.markets, XAUTRY: { ...xau, contracts } } });
  }

  for (const keep of [1, 0]) {
    test(`shows the empty message with ${keep} priced contract(s), as the yield curve does`, async ({ page, feed }) => {
      void feed;
      // Registered after the shared fixture's route, so it answers MARKET_URL first.
      await page.route(MARKET_URL, (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: pricedXau(keep) }),
      );
      await page.goto('/');
      await showMarket(page, 'XAUTRY');
      await showPrice(page);
      await expect(page.getByTestId('price-curve-empty')).toHaveText(NOT_ENOUGH_PRICED_CONTRACTS);
      await expect(page.getByTestId('price-curve-svg')).toHaveCount(0);
      await expect(page.getByTestId('price-curve')).toHaveAttribute('aria-label', /XAU\/TRY futures price curve/);
      // Nothing to step through: still one static image for VoiceOver.
      await expect(page.getByTestId('price-curve')).toHaveAttribute('role', 'img');
    });
  }
});
