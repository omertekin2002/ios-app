import type { Page } from '@playwright/test';

import { curveAccessibilityLabel, curvePointsOf, curveReadoutOf } from '../src/lib/curve.ts';
import { findFund } from '../src/lib/fund-detail.ts';
import { priceChartAccessibilityLabel, priceReadoutOf } from '../src/lib/price-chart.ts';
import { priceCurveAccessibilityLabel, priceCurvePointsOf, priceCurveReadoutOf } from '../src/lib/price-curve.ts';
import { expect, fundsFixture, marketOf, test } from './fixture.ts';

// Each chart with enough points is one adjustable element for VoiceOver: its summary as the label
// and the selected point's read-out as the value, stepped through by swiping up or down. React
// Native Web renders `adjustable` as `role="slider"` and the value as `aria-valuetext`; it has no
// equivalent of VoiceOver's increment and decrement, so stepping itself is covered by
// `src/lib/chart-touch.test.ts` and checked on an iOS simulator (AGENTS.md).

/** Clicks the drawn point at `index` of the chart whose points have the test ID `pointTestID`. */
async function clickPoint(page: Page, svgTestID: string, pointTestID: string, index: number) {
  const point = page.getByTestId(pointTestID).nth(index);
  await expect(point).toBeAttached();
  const box = (await page.getByTestId(svgTestID).boundingBox())!;
  const cx = Number(await point.getAttribute('cx'));
  const cy = Number(await point.getAttribute('cy'));
  await page.mouse.click(box.x + cx, box.y + cy);
}

test('the yield curve is adjustable, labelled with its summary, valued with the selected contract', async ({ page }) => {
  await page.goto('/');
  const usd = marketOf('USDTRY');
  const points = curvePointsOf(usd);
  const chart = page.getByTestId('yield-curve');
  await expect(chart).toHaveAttribute('role', 'slider');
  await expect(chart).toHaveAttribute('aria-label', curveAccessibilityLabel(usd, points));
  // Nothing selected: no value.
  await expect(chart).not.toHaveAttribute('aria-valuetext', /.*/);
  // The board has exactly one adjustable element: the chart.
  await expect(page.getByRole('slider')).toHaveCount(1);

  await clickPoint(page, 'yield-curve-svg', 'yield-curve-point', 1);
  await expect(chart).toHaveAttribute('aria-valuetext', curveReadoutOf(usd, points[1]!).accessibilityLabel);
  // The value is the read-out VoiceOver already reads for the read-out button.
  await expect(page.getByTestId('curve-readout')).toHaveAttribute(
    'aria-label',
    curveReadoutOf(usd, points[1]!).accessibilityLabel,
  );

  const last = points.length - 1;
  await clickPoint(page, 'yield-curve-svg', 'yield-curve-point', last);
  await expect(chart).toHaveAttribute('aria-valuetext', curveReadoutOf(usd, points[last]!).accessibilityLabel);

  // Tapping it again clears the selection, and the value with it.
  await clickPoint(page, 'yield-curve-svg', 'yield-curve-point', last);
  await expect(page.getByTestId('yield-curve-selected')).toHaveCount(0);
  await expect(chart).not.toHaveAttribute('aria-valuetext', /.*/);
});

test('the price curve is adjustable too, and switching back to Yield clears the value', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('curve-tab-price').click();
  const usd = marketOf('USDTRY');
  const points = priceCurvePointsOf(usd);
  const chart = page.getByTestId('price-curve');
  await expect(chart).toHaveAttribute('role', 'slider');
  await expect(chart).toHaveAttribute('aria-label', priceCurveAccessibilityLabel(usd, points));
  await expect(chart).not.toHaveAttribute('aria-valuetext', /.*/);

  await clickPoint(page, 'price-curve-svg', 'price-curve-point', 0);
  await expect(chart).toHaveAttribute('aria-valuetext', priceCurveReadoutOf(usd, points[0]!).accessibilityLabel);

  await page.getByTestId('curve-tab-yield').click();
  await expect(page.getByTestId('yield-curve')).toHaveAttribute('role', 'slider');
  await expect(page.getByTestId('yield-curve')).not.toHaveAttribute('aria-valuetext', /.*/);
});

test('switching market clears the chart\'s value', async ({ page }) => {
  await page.goto('/');
  const chart = page.getByTestId('yield-curve');
  await clickPoint(page, 'yield-curve-svg', 'yield-curve-point', 0);
  await expect(chart).toHaveAttribute('aria-valuetext', /USD\/TRY/);

  await page.getByTestId('market-tab-XAUTRY').click();
  await expect(page.getByTestId('market-tab-XAUTRY')).toHaveAttribute('aria-selected', 'true');
  await expect(chart).toHaveAttribute('role', 'slider');
  await expect(chart).not.toHaveAttribute('aria-valuetext', /.*/);
});

test('a fund\'s price chart is adjustable, valued with the selected day\'s price', async ({ page }) => {
  await page.goto('/fund/AAL');
  const fund = findFund(fundsFixture, 'AAL')!;
  const published = fund.priceHistory.flatMap((point) =>
    point.price === null ? [] : [{ date: point.date, price: point.price }],
  );
  const chart = page.getByTestId('price-chart');
  await expect(chart).toHaveAttribute('role', 'slider');
  await expect(chart).toHaveAttribute('aria-label', priceChartAccessibilityLabel(fund.priceHistory));
  await expect(chart).not.toHaveAttribute('aria-valuetext', /.*/);
  await expect(page.getByRole('slider')).toHaveCount(1);

  // The price chart draws a line, not dots: click where the line's last point is.
  const line = page.getByTestId('price-chart-line');
  await expect(line).toHaveAttribute('d', /^M/);
  const d = (await line.getAttribute('d')) ?? '';
  const coords = [...d.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]) }));
  const box = (await page.getByTestId('price-chart-svg').boundingBox())!;
  const last = coords[coords.length - 1]!;
  await page.mouse.click(box.x + last.x, box.y + last.y);
  await expect(chart).toHaveAttribute('aria-valuetext', 'Price on 3 Dec 2026: 3.803447');
  expect(priceReadoutOf(published[published.length - 1]!).accessibilityLabel).toBe('Price on 3 Dec 2026: 3.803447');
});

test('the chart titles are headings, as the Pinned and All sections are', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Implied annual yield', exact: true })).toBeVisible();
  await page.getByTestId('curve-tab-price').click();
  await expect(page.getByRole('heading', { name: 'Futures price', exact: true })).toBeVisible();

  await page.goto('/fund/AAL');
  await expect(page.getByRole('heading', { name: 'Price history', exact: true })).toBeVisible();
});
