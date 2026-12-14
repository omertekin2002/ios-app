import { contractDetailGroups, NO_LONGER_LISTED } from '../src/lib/contract-detail.ts';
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

test('a contract\'s Session group shows its published open, high, low, volume and update time', async ({ page }) => {
  const usd = marketOf('USDTRY');
  const first = usd.contracts[0]!;
  await page.goto(`/contract/USDTRY/${first.symbol}`);

  const session = page.getByTestId('detail-group-session');
  await expect(page.getByTestId('detail-heading-session')).toHaveText('Session');
  await expect(page.getByTestId('detail-heading-session')).toHaveAttribute('role', 'heading');
  const headingOrder = await page
    .locator('[data-testid^="detail-heading-"]')
    .evaluateAll((elements) => elements.map((element) => element.getAttribute('data-testid')));
  expect(headingOrder).toEqual([
    'detail-heading-history',
    'detail-heading-prices',
    'detail-heading-session',
    'detail-heading-yield-maturity',
    'detail-heading-data',
  ]);
  const rows = session.locator('[data-testid^="detail-row-"]');
  await expect(rows).toHaveCount(5);
  const labels = await rows.evaluateAll((elements) => elements.map((element) => element.getAttribute('aria-label')));
  expect(labels).toEqual([
    'Open: 52.1500',
    'High: 52.1500',
    'Low: 52.0930',
    'Volume: 313,576',
    'Updated at: 2026-12-01 18:09 (UTC+03:00)',
  ]);
  await expect(session.locator('[data-testid^="detail-value-"]')).toHaveText([
    '52.1500',
    '52.1500',
    '52.0930',
    '313,576',
    '2026-12-01 18:09 (UTC+03:00)',
  ]);
  // "Data" keeps only the source; the update time moved next to the values it belongs to.
  await expect(page.getByTestId('detail-group-data').locator('[data-testid^="detail-row-"]')).toHaveCount(1);
  await expect(page.getByTestId('detail-group-data').getByTestId('detail-row-source')).toBeVisible();
  await expect(page.getByTestId('detail-row-updated-at')).toHaveCount(1);
  await expect(page.getByText(/turnover/i)).toHaveCount(0);
});

test('a volume of 0 shows as 0, and a contract without session values shows — for each', async ({ page }) => {
  const usd = marketOf('USDTRY');
  const quiet = usd.contracts.find((contract) => contract.volume === 0)!;
  await page.goto(`/contract/USDTRY/${quiet.symbol}`);
  await expect(page.getByTestId('detail-value-volume')).toHaveText('0');
  await expect(page.getByTestId('detail-row-volume')).toHaveAttribute('aria-label', 'Volume: 0');
  await expect(page.getByTestId('detail-value-updated-at')).toHaveText('2026-11-30 16:37 (UTC+03:00)');

  const blank = usd.contracts.find((contract) => contract.open === null && contract.volume === null)!;
  const rows = contractDetailGroups(blank, usd).find((group) => group.key === 'session')!.rows;
  await page.goto(`/contract/USDTRY/${blank.symbol}`);
  for (const row of rows) {
    await expect(page.getByTestId(`detail-value-${row.key}`)).toHaveText('—');
    await expect(page.getByTestId(`detail-row-${row.key}`)).toHaveAttribute('aria-label', `${row.label}: not available`);
  }
});
