import { formatTimestamp } from '../src/lib/format.ts';
import { fundRowsOf } from '../src/lib/funds.ts';
import { OFFLINE_NOTICE } from '../src/lib/load-state.ts';
import { expect, fundsFixture, marketOf, test } from './fixture.ts';

const rows = fundRowsOf(fundsFixture);

test('funds.json is fetched only once the Funds tab opens, then lists the funds by 1-year return', async ({
  page,
  feed,
}) => {
  await page.goto('/');
  await expect(page.getByTestId('contract-row')).toHaveCount(marketOf('USDTRY').contracts.length);
  expect(feed.fundsRequests).toBe(0);

  await page.getByTestId('tab-funds').click();
  await expect(page).toHaveURL(/\/funds$/);
  await expect(page.getByTestId('fund-row')).toHaveCount(fundsFixture.funds.length);
  expect(feed.fundsRequests).toBe(1);

  const codes = page.getByTestId('fund-code');
  const returns = page.getByTestId('fund-return');
  for (const [index, row] of rows.slice(0, 4).entries()) {
    await expect(codes.nth(index)).toHaveText(row.code);
    await expect(returns.nth(index)).toHaveText(row.returnText);
    await expect(page.getByTestId('fund-horizon').nth(index)).toHaveText('1 yr');
    await expect(page.getByTestId('fund-name').nth(index)).toHaveText(row.name);
    await expect(page.getByTestId('fund-umbrella').nth(index)).toHaveText(row.umbrella);
    await expect(page.getByTestId('fund-risk').nth(index)).toHaveText(row.risk);
    await expect(page.getByTestId('fund-row').nth(index)).toHaveAttribute('aria-label', row.accessibilityLabel);
  }
  // Funds without a 1-year return come last, with "—".
  await expect(returns.last()).toHaveText('—');
  await expect(codes.last()).toHaveText(rows.at(-1)?.code ?? '');

  await expect(page.getByTestId('funds-caption')).toHaveText(
    `Data from fund-returns (TEFAS), fetched ${formatTimestamp(fundsFixture.fetchedAt)}.`,
  );

  // Back to the board and again: the tab keeps its list and does not download it again.
  await page.getByTestId('tab-futures').click();
  await expect(page.getByTestId('spot-header')).toBeVisible();
  await page.getByTestId('tab-funds').click();
  await expect(page.getByTestId('fund-row')).toHaveCount(fundsFixture.funds.length);
  expect(feed.fundsRequests).toBe(1);
});

test.describe('offline', () => {
  // Chromium logs every aborted request as a console error; that one is expected here.
  test.use({ allowedConsoleErrors: [/^Failed to load resource: net::ERR_INTERNET_DISCONNECTED$/] });

  test('with a saved copy shows it with an offline notice', async ({ page, feed }) => {
    await page.goto('/funds');
    await expect(page.getByTestId('fund-row')).toHaveCount(fundsFixture.funds.length);

    feed.goOffline();
    await page.reload();
    await expect(page.getByTestId('freshness-notice')).toHaveText(OFFLINE_NOTICE);
    await expect(page.getByTestId('fund-row')).toHaveCount(fundsFixture.funds.length);
  });

  test.describe('with no saved copy', () => {
    test.use({ startOffline: true });

    test('shows the error state with a retry', async ({ page, feed }) => {
      await page.goto('/funds');
      await expect(page.getByTestId('funds-error')).toContainText("Can't reach the fund data.");
      const before = feed.fundsRequests;
      await page.getByTestId('funds-retry').click();
      await expect.poll(() => feed.fundsRequests).toBeGreaterThan(before);
      await expect(page.getByTestId('funds-error')).toBeVisible();
    });
  });
});
