/**
 * The contract detail screen's "History" section (its default Yield view), drawn from futuresyield's history archive
 * (answered from `src/data/market/fixtures/history.USDTRY.trimmed.json`, see `fixture.ts`).
 */

import { parseMarketHistory } from '../src/data/market/history.ts';
import { historyUrl } from '../src/data/market/history-load.ts';
import {
  contractHistorySeries,
  HISTORY_SAVED_COPY,
  HISTORY_UNAVAILABLE,
  NOT_ENOUGH_CLOSES,
  historyAccessibilityLabel,
  YIELD_MEASURE,
} from '../src/lib/contract-history.ts';
import { DEFAULT_SEPARATORS, setNumberSeparators } from '../src/lib/separators.ts';
import { expect, HISTORY_BODY, marketOf, test } from './fixture.ts';

const history = parseMarketHistory(JSON.parse(HISTORY_BODY), 'USDTRY');
const CAPTION = "End-of-day closes from futuresyield's history archive, latest 1 Dec 2026.";
const LEFT_OUT = "2 closes captured after midnight aren't shown.";

test('a USD/TRY contract charts its published annual yield at each archived close, with labels and a caption', async ({
  page,
}) => {
  const series = contractHistorySeries(history, 'USDTRYZ2026');
  await page.goto('/contract/USDTRY/USDTRYZ2026');

  await expect(page.getByRole('heading', { name: 'History', exact: true })).toBeVisible();
  const chart = page.getByTestId('history-chart');
  await expect(chart).toHaveAttribute('role', 'slider');
  await expect(chart).toHaveAttribute('aria-label', historyAccessibilityLabel(series, YIELD_MEASURE));
  await expect(chart).toHaveAttribute(
    'aria-label',
    'Annual yield at 6 closes from 12 Nov to 1 Dec 2026, lowest 32.16%, highest 35.44%',
  );
  await expect(page.getByTestId('history-chart-y-label')).toHaveText(['35.44%', '32.16%']);
  await expect(page.getByTestId('history-chart-x-label')).toHaveText(['12 Nov 2026', '1 Dec 2026']);
  // One unbroken line through the six closes drawn (10 and 11 Nov were captured after midnight).
  const path = await page.getByTestId('history-chart-line').getAttribute('d');
  expect(path?.match(/[ML]/g)).toEqual(['M', 'L', 'L', 'L', 'L', 'L']);
  await expect(page.getByTestId('history-caption')).toHaveText([CAPTION, LEFT_OUT]);

  // The rest of the screen is as before.
  await expect(page.getByTestId('detail-heading-prices')).toBeVisible();
  await expect(page.getByTestId('detail-row-last')).toBeVisible();
  await expect(page.getByTestId('contract-pin')).toBeVisible();
});

test('a null yield breaks the line and is never a label', async ({ page }) => {
  await page.goto('/contract/USDTRY/USDTRYK2027');
  await expect(page.getByTestId('history-chart-y-label')).toHaveText(['33.42%', '32.02%']);
  const path = await page.getByTestId('history-chart-line').getAttribute('d');
  expect(path?.match(/[ML]/g)).toEqual(['M', 'L', 'L', 'M', 'L']);
  await expect(page.getByTestId('history-chart')).toHaveAttribute(
    'aria-label',
    'Annual yield at 5 closes (1 more without a published yield) from 12 Nov to 1 Dec 2026, lowest 32.02%, highest 33.42%',
  );
});

test('the board never downloads the archive; opening contracts downloads it once per market', async ({ page, feed }) => {
  const usd = marketOf('USDTRY');
  await page.goto('/');
  await expect(page.getByTestId('contract-row')).toHaveCount(usd.contracts.length);
  // Give a stray request time to show up.
  await page.waitForTimeout(500);
  expect(feed.historyRequests).toEqual([]);

  await page.getByTestId('contract-row').first().click();
  await expect(page.getByTestId('history-chart')).toBeVisible();
  expect(feed.historyRequests).toEqual([historyUrl('USDTRY')]);

  // Another contract of the same market shares it.
  await page.goBack();
  await page.getByTestId('contract-row').nth(1).click();
  await expect(page).toHaveURL(new RegExp(`/contract/USDTRY/${usd.contracts[1]!.symbol}$`));
  await expect(page.getByTestId('contract-history')).toBeVisible();
  await expect(page.getByTestId('history-loading')).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(feed.historyRequests).toEqual([historyUrl('USDTRY')]);
});

test('a contract with fewer than two archived yields says so instead of a chart', async ({ page }) => {
  await page.goto('/contract/USDTRY/USDTRYH2028');
  await expect(page.getByTestId('history-not-enough')).toHaveText(NOT_ENOUGH_CLOSES);
  await expect(page.getByTestId('history-chart')).toHaveCount(0);
  // No close of this contract was left out, so there is no such line.
  await expect(page.getByTestId('history-caption')).toHaveText([CAPTION]);
  await expect(page.getByTestId('detail-row-last')).toBeVisible();
});

test.describe('when the archive fails', () => {
  test.use({ allowedConsoleErrors: [/^Failed to load resource: the server responded with a status of 503/] });

  test('"History unavailable." and a working "Try again", with the rest of the screen intact', async ({ page, feed }) => {
    feed.serveHistory({ status: 503 });
    await page.goto('/contract/USDTRY/USDTRYZ2026');

    await expect(page.getByTestId('history-unavailable')).toContainText(HISTORY_UNAVAILABLE);
    await expect(page.getByTestId('history-chart')).toHaveCount(0);
    await expect(page.getByTestId('detail-row-last')).toBeVisible();
    await expect(page.getByTestId('detail-row-annual-yield')).toBeVisible();

    feed.serveHistory('fixture');
    await page.getByTestId('history-retry').click();
    await expect(page.getByTestId('history-chart')).toBeVisible();
    await expect(page.getByTestId('history-unavailable')).toHaveCount(0);
    expect(feed.historyRequests).toHaveLength(2);
  });
});

test('an archive in an unknown schema version shows "History unavailable."', async ({ page, feed }) => {
  const future = JSON.parse(HISTORY_BODY);
  future.schema_version = 2;
  feed.serveHistory({ body: JSON.stringify(future) });
  await page.goto('/contract/USDTRY/USDTRYZ2026');
  await expect(page.getByTestId('history-unavailable')).toContainText(HISTORY_UNAVAILABLE);
  await expect(page.getByTestId('detail-row-last')).toBeVisible();
});

test('one malformed archived day is skipped and the rest still draw', async ({ page, feed }) => {
  const raw = JSON.parse(HISTORY_BODY);
  raw.days[3].market.contracts = 'broken'; // 13 Nov, the lowest close
  feed.serveHistory({ body: JSON.stringify(raw) });
  await page.goto('/contract/USDTRY/USDTRYZ2026');
  await expect(page.getByTestId('history-chart-y-label')).toHaveText(['35.44%', '33.56%']);
});

test.describe('offline after one good load', () => {
  test.use({ allowedConsoleErrors: [/^Failed to load resource: net::ERR_INTERNET_DISCONNECTED$/] });

  test('shows the saved chart and says it is a saved copy', async ({ page, feed }) => {
    await page.goto('/contract/USDTRY/USDTRYZ2026');
    await expect(page.getByTestId('history-chart')).toBeVisible();
    await expect(page.getByTestId('history-caption')).toHaveText([CAPTION, LEFT_OUT]);

    feed.goOffline();
    const before = feed.historyRequests.length;
    await page.reload();

    await expect(page.getByTestId('history-chart')).toBeVisible();
    await expect(page.getByTestId('history-chart-y-label')).toHaveText(['35.44%', '32.16%']);
    await expect(page.getByTestId('history-caption')).toHaveText([CAPTION, LEFT_OUT, HISTORY_SAVED_COPY]);
    expect(feed.historyRequests.length).toBeGreaterThan(before);
  });
});

test.describe('in Turkish', () => {
  test.use({ locale: 'tr-TR' });

  test('labels and the spoken summary use the device’s separators', async ({ page }) => {
    setNumberSeparators({ decimal: ',', grouping: '.' });
    let label: string;
    try {
      label = historyAccessibilityLabel(contractHistorySeries(history, 'USDTRYZ2026'), YIELD_MEASURE);
    } finally {
      setNumberSeparators(DEFAULT_SEPARATORS);
    }
    await page.goto('/contract/USDTRY/USDTRYZ2026');
    await expect(page.getByTestId('history-chart-y-label')).toHaveText(['35,44%', '32,16%']);
    await expect(page.getByTestId('history-chart')).toHaveAttribute('aria-label', label);
    expect(label).toContain('lowest 32,16%, highest 35,44%');
  });
});
