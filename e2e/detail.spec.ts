import { NO_LONGER_LISTED } from '../src/lib/contract-detail.ts';
import { formatPercent, formatPrice } from '../src/lib/format.ts';
import { expect, marketOf, test } from './fixture.ts';

test('opens the first USD/TRY contract with its published values, then goes back', async ({ page }) => {
  const usd = marketOf('USDTRY');
  const first = usd.contracts[0];
  if (first === undefined) throw new Error('The fixture has no USD/TRY contracts');

  await page.goto('/');
  await page.getByTestId('contract-row').first().click();

  await expect(page).toHaveURL(new RegExp(`/contract/USDTRY/${first.symbol}$`));
  await expect(page.getByTestId('detail-value-last')).toHaveText(formatPrice(first.last, usd.priceDigits));
  await expect(page.getByTestId('detail-value-annual-yield')).toHaveText(
    formatPercent(first.annualizedYieldPercent),
  );
  await expect(page.getByTestId('detail-value-maturity-date')).toHaveText(first.maturityDate);

  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByTestId('contract-row')).toHaveCount(usd.contracts.length);
});

test('a deep link to an unknown contract says it is no longer listed', async ({ page }) => {
  await page.goto('/contract/USDTRY/NOT-A-CONTRACT');

  await expect(page.getByTestId('contract-not-listed')).toContainText(NO_LONGER_LISTED);
  await page.getByTestId('contract-back').click();
  await expect(page.getByTestId('spot-header')).toBeVisible();
});
