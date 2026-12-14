/**
 * With a Turkish locale the app writes numbers with `,` for decimals and `.` for grouping, as an
 * iPhone set to a Turkish region does, without changing a digit. Expected texts are written out, and
 * the full labels are built with the same separators set in this process only while computing them.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';

import { FUNDS_URL } from '../src/data/funds/fetch.ts';
import type { Fund } from '../src/data/funds/schema.ts';
import { contractAccessibilityLabel, spotAccessibilityLabel } from '../src/lib/board.ts';
import { contractDetailGroups } from '../src/lib/contract-detail.ts';
import { curveAccessibilityLabel, curvePointsOf } from '../src/lib/curve.ts';
import { formatSignedPercent } from '../src/lib/format.ts';
import { findFund, fundDetailRows } from '../src/lib/fund-detail.ts';
import { fundRowsOf } from '../src/lib/funds.ts';
import { priceChartAccessibilityLabel } from '../src/lib/price-chart.ts';
import { DEFAULT_SEPARATORS, setNumberSeparators } from '../src/lib/separators.ts';
import { expect, fundsFixture, marketOf, test } from './fixture.ts';

test.use({ locale: 'tr-TR' });

/** `compute()`'s result with `,` for decimals and `.` for grouping; other specs keep the default. */
function inTurkish<T>(compute: () => T): T {
  setNumberSeparators({ decimal: ',', grouping: '.' });
  try {
    return compute();
  } finally {
    setNumberSeparators(DEFAULT_SEPARATORS);
  }
}

test('the board writes prices, yields and changes with Turkish separators', async ({ page }) => {
  const usd = marketOf('USDTRY');
  await page.goto('/');

  await expect(page.getByTestId('spot-last')).toHaveText('50,8367');
  await expect(page.getByTestId('spot-header')).toContainText('+0,10%');
  await expect(page.getByTestId('spot-header')).toHaveAttribute('aria-label', inTurkish(() => spotAccessibilityLabel(usd)));

  const rows = page.getByTestId('contract-row');
  await expect(rows).toHaveCount(usd.contracts.length);
  await expect(rows.first()).toContainText('35,44% / yr');
  // Each row's published change, as the spot header writes its change.
  await expect(rows.first().getByTestId('contract-change')).toHaveText('-0,07%');
  await expect(rows.getByTestId('contract-change')).toHaveText(
    inTurkish(() => usd.contracts.map((contract) => formatSignedPercent(contract.changePercent))),
  );
  await expect(rows.nth(9).getByTestId('contract-change')).toHaveText('+0,29%');
  for (const [index, contract] of usd.contracts.slice(0, 3).entries()) {
    await expect(rows.nth(index)).toHaveAttribute(
      'aria-label',
      inTurkish(() => contractAccessibilityLabel(contract, usd.priceDigits)),
    );
  }

  // The curve's labels, its spoken summary and the read-out of a selected contract.
  await expect(page.getByTestId('yield-curve')).toHaveAttribute(
    'aria-label',
    inTurkish(() => curveAccessibilityLabel(usd, curvePointsOf(usd))),
  );
  const yLabels = await page.getByTestId('yield-curve-svg').locator('text').allTextContents();
  expect(yLabels.filter((text) => text.endsWith('%'))).not.toHaveLength(0);
  for (const text of yLabels.filter((label) => label.endsWith('%'))) expect(text).toMatch(/^\d+,\d\d%$/);
  await page.getByTestId('yield-curve-point').first().click({ force: true });
  await expect(page.getByTestId('curve-readout')).toHaveText('USDTRYZ2026 · 35,44% · 30 days');

  // Gold: a price with grouping and a negative change.
  await page.getByTestId('market-tab-XAUTRY').click();
  await expect(page.getByTestId('spot-last')).toHaveText('5.890,61');
  await expect(page.getByTestId('spot-header')).toContainText('-0,14%');
});

test('the Funds tab counts funds with Turkish grouping', async ({ page }) => {
  // 1,078 funds: the fixture's twelve, then copies of them under codes no search below matches.
  const body = JSON.parse(
    readFileSync(path.join(__dirname, '..', 'src', 'data', 'funds', 'fixtures', 'funds.trimmed.json'), 'utf8'),
  ) as { funds: Array<Record<string, unknown>>; fundCount?: number };
  const originals = body.funds;
  body.funds = Array.from({ length: 1078 }, (_, i) =>
    i < originals.length
      ? originals[i]!
      : { ...originals[i % originals.length]!, code: `Q${i}`, name: `COPY ${i}` },
  );
  body.fundCount = body.funds.length;
  await page.route(FUNDS_URL, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
  );

  await page.goto('/funds');
  await expect(page.getByTestId('umbrella-chip-all')).toHaveAttribute('aria-label', 'Fund type: All types, 1.078 funds');
  await page.getByTestId('funds-search').fill('aal');
  await expect(page.getByTestId('funds-count')).toHaveText('1 of 1.078 funds');

  const [aal] = inTurkish(() => fundRowsOf(fundsFixture, '1y', 'aal'));
  await expect(page.getByTestId('fund-return')).toHaveText([aal!.returnText]);
  expect(aal!.returnText).toBe('39,11%');
  await expect(page.getByTestId('fund-row')).toHaveAttribute('aria-label', aal!.accessibilityLabel);
});

test('a contract\'s Session rows use Turkish separators without changing a digit', async ({ page }) => {
  const usd = marketOf('USDTRY');
  const first = usd.contracts[0]!;
  await page.goto(`/contract/USDTRY/${first.symbol}`);

  await expect(page.getByTestId('detail-value-open')).toHaveText('52,1500');
  await expect(page.getByTestId('detail-value-low')).toHaveText('52,0930');
  await expect(page.getByTestId('detail-value-volume')).toHaveText('313.576');
  const session = inTurkish(() => contractDetailGroups(first, usd)).find((group) => group.key === 'session')!;
  for (const row of session.rows) {
    await expect(page.getByTestId(`detail-value-${row.key}`)).toHaveText(row.value);
    await expect(page.getByTestId(`detail-row-${row.key}`)).toHaveAttribute('aria-label', row.accessibilityLabel);
  }
});

test('a fund\'s size, price, returns and price chart use Turkish separators with every published digit', async ({
  page,
}) => {
  const fund = findFund(fundsFixture, 'AAL') as Fund;
  await page.goto('/fund/AAL');

  await expect(page.getByTestId('detail-value-size')).toHaveText('1.097.694.261,28 TRY');
  await expect(page.getByTestId('detail-value-latest-price')).toHaveText('3,803447 on 2026-12-03');
  await expect(page.getByTestId('detail-value-return-1y')).toHaveText('39,11%');
  for (const row of inTurkish(() => fundDetailRows(fund))) {
    await expect(page.getByTestId(`detail-value-${row.key}`)).toHaveText(row.value);
    await expect(page.getByTestId(`detail-row-${row.key}`)).toHaveAttribute('aria-label', row.accessibilityLabel);
  }

  await expect(page.getByTestId('price-chart')).toHaveAttribute(
    'aria-label',
    inTurkish(() => priceChartAccessibilityLabel(fund.priceHistory)),
  );
  await expect(page.getByTestId('price-chart-y-label')).toHaveText(['3,803447', '3,784365']);

  // The last day: the same price the "Latest price" row shows.
  const box = (await page.getByTestId('price-chart-svg').boundingBox())!;
  await page.mouse.click(box.x + box.width - 2, box.y + box.height / 2);
  await expect(page.getByTestId('price-readout')).toHaveText('3 Dec 2026 · 3,803447');
  await expect(page.getByTestId('price-readout')).toHaveAttribute('aria-label', 'Price on 3 Dec 2026: 3,803447');
});
