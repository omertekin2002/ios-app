import { spotAccessibilityLabel } from '../src/lib/board.ts';
import { curveAccessibilityLabel, curvePointsOf } from '../src/lib/curve.ts';
import { formatPrice } from '../src/lib/format.ts';
import { expect, marketOf, test } from './fixture.ts';
import type { Page } from '@playwright/test';

/** The board shows `key`'s spot, rows and curve, with only its tab selected. */
async function expectBoardFor(page: Page, key: string) {
  const market = marketOf(key);
  await expect(page.getByTestId(`market-tab-${key}`)).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('spot-last')).toHaveText(formatPrice(market.spot.last, market.priceDigits));
  await expect(page.getByTestId('spot-header')).toHaveAttribute('aria-label', spotAccessibilityLabel(market));
  await expect(page.getByTestId('contract-row')).toHaveCount(market.contracts.length);
  await expect(page.getByTestId('yield-curve')).toHaveAttribute(
    'aria-label',
    curveAccessibilityLabel(market, curvePointsOf(market)),
  );
  await expect(page.locator('[data-testid^="market-tab-"][aria-selected="true"]')).toHaveCount(1);
}

test('switches markets and reopens on the last one chosen', async ({ page }) => {
  await page.goto('/');
  await expectBoardFor(page, 'USDTRY');

  await page.getByTestId('market-tab-EURTRY').click();
  await expectBoardFor(page, 'EURTRY');

  await page.getByTestId('market-tab-XAUTRY').click();
  await expectBoardFor(page, 'XAUTRY');

  await page.reload();
  await expectBoardFor(page, 'XAUTRY');
});
