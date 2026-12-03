import { expect, test } from './fixture.ts';

// One point per available contract with a published annual yield in the committed fixture.
const POINTS = { USDTRY: 16, EURTRY: 4, XAUTRY: 3 } as const;

for (const [key, count] of Object.entries(POINTS)) {
  test(`draws ${count} curve points for ${key}`, async ({ page }) => {
    await page.goto('/');
    await page.getByTestId(`market-tab-${key}`).click();
    await expect(page.getByTestId(`market-tab-${key}`)).toHaveAttribute('aria-selected', 'true');

    const line = page.getByTestId('yield-curve-line');
    // The path is "M x y L x y …": one command per point.
    await expect(line).toHaveAttribute('d', new RegExp(`^M[^ML]+(?: L[^ML]+){${count - 1}}$`));
  });
}
