import { spotAccessibilityLabel } from '../src/lib/board.ts';
import { formatPrice } from '../src/lib/format.ts';
import { expect, marketOf, test } from './fixture.ts';

test('opens on USD/TRY with the fixture spot, one row per contract and fresh data', async ({ page }) => {
  const usd = marketOf('USDTRY');
  await page.goto('/');

  await expect(page.getByTestId('market-tab-USDTRY')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('spot-last')).toHaveText(formatPrice(usd.spot.last, usd.priceDigits));
  await expect(page.getByTestId('spot-header')).toHaveAttribute('aria-label', spotAccessibilityLabel(usd));
  await expect(page.getByTestId('contract-row')).toHaveCount(usd.contracts.length);
  await expect(page.getByTestId('freshness-label')).toHaveText('Up to date');
  await expect(page.getByTestId('freshness-age')).toHaveText('Updated 10 min ago');
});
