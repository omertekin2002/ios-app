import { expect, test } from './fixture.ts';

// The fixture was generated on Wednesday 2026-12-02 at 07:42 Istanbul time, with hourly refreshes.

test.describe('more than two refresh intervals old on a weekday inside 09:20–23:20 Istanbul time', () => {
  test.use({ now: Date.parse('2026-12-02T12:00:00+03:00') });

  test('says the data is delayed', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('freshness-label')).toHaveText('Delayed');
    await expect(page.getByTestId('freshness-age')).toHaveText('Updated 4 h ago');
  });
});

test.describe('on a weekend', () => {
  test.use({ now: Date.parse('2026-12-05T12:00:00+03:00') });

  test('says the market is closed', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('freshness-label')).toHaveText('Market closed');
    await expect(page.getByTestId('freshness-age')).toHaveText('Updated 3 d ago');
  });
});
