import { OFFLINE_NOTICE } from '../src/lib/market-state.ts';
import { expect, marketOf, test } from './fixture.ts';

// Chromium logs every aborted request as a console error; that one is expected here.
test.use({ allowedConsoleErrors: [/^Failed to load resource: net::ERR_INTERNET_DISCONNECTED$/] });

test.describe('offline with no saved copy', () => {
  test.use({ startOffline: true });

  test('shows the error screen', async ({ page, feed }) => {
    await page.goto('/');
    await expect(page.getByTestId('market-error')).toContainText("Can't reach the market data.");
    await expect(page.getByTestId('contract-row')).toHaveCount(0);
    expect(feed.requests).toBeGreaterThan(0);
  });
});

test('offline after one good load shows the saved copy', async ({ page, feed }) => {
  const usd = marketOf('USDTRY');
  await page.goto('/');
  await expect(page.getByTestId('contract-row')).toHaveCount(usd.contracts.length);

  feed.goOffline();
  const before = feed.requests;
  await page.reload();

  await expect(page.getByTestId('freshness-notice')).toHaveText(OFFLINE_NOTICE);
  await expect(page.getByTestId('contract-row')).toHaveCount(usd.contracts.length);
  expect(feed.requests).toBeGreaterThan(before);
});
