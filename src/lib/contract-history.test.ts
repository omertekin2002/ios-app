import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { NetworkError } from '../data/http.ts';
import { parseMarketHistory, type MarketHistory } from '../data/market/history.ts';
import {
  contractHistoryOf,
  contractHistorySeries,
  contractPriceSeries,
  hasEnoughCloses,
  HISTORY_HEADING,
  HISTORY_LOADING,
  HISTORY_READOUT_HINT,
  HISTORY_SAVED_COPY,
  HISTORY_STEP_HINT,
  HISTORY_SWITCH_LABELS,
  historiesReducer,
  historyAccessibilityLabel,
  historyCaption,
  historyLayout,
  historyPriceDigits,
  historyReadoutOf,
  historyViewOf,
  NOT_ENOUGH_CLOSES,
  priceMeasure,
  selectableCloses,
  spotHistoryCaption,
  spotHistoryOf,
  spotHistorySeries,
  spotMeasure,
  widestHistoryLabel,
  YIELD_MEASURE,
  type ContractHistorySeries,
} from './contract-history.ts';
import { keyAfterAction, nearestPointAt } from './chart-touch.ts';
import { initialLoadState } from './load-state.ts';
import { DEFAULT_SEPARATORS, setNumberSeparators } from './separators.ts';

function rawFixture(): any {
  const url = new URL('../data/market/fixtures/history.USDTRY.trimmed.json', import.meta.url);
  return JSON.parse(readFileSync(url, 'utf8'));
}

function history(): MarketHistory {
  return parseMarketHistory(rawFixture(), 'USDTRY');
}

/** `,` for decimals and `.` for grouping, as a device set to a Turkish region writes numbers. */
const TR = { decimal: ',', grouping: '.' };

const BOX = { width: 360, height: 160, padding: { top: 10, right: 10, bottom: 24, left: 60 } };

/** The commands of an `M … L …` path, e.g. `['M', 'L', 'M']`. */
function commands(path: string): string[] {
  return [...path.matchAll(/([ML])(-?[\d.]+) (-?[\d.]+)/g)].map((m) => m[1] as string);
}

// --- series ---

test('one point per archived close that lists the exact symbol, with its published annual yield, in date order', () => {
  const series = contractHistorySeries(history(), 'USDTRYZ2026');
  assert.deepEqual(series.points, [
    { date: '2026-11-12', value: 34.12124214161856 },
    { date: '2026-11-13', value: 32.15876435669427 },
    { date: '2026-11-16', value: 33.92427004063057 },
    { date: '2026-11-17', value: 33.55715978396139 },
    { date: '2026-11-18', value: 34.865779090027615 },
    { date: '2026-12-01', value: 35.43543236628539 },
  ]);
  // 10 and 11 Nov were captured after midnight (date ≠ market_date): left out and counted.
  assert.equal(series.leftOut, 2);
  assert.equal(hasEnoughCloses(series), true);
});

test('matches the symbol exactly: a prefix or another contract is never read', () => {
  assert.deepEqual(contractHistorySeries(history(), 'USDTRYZ202').points, []);
  assert.deepEqual(contractHistorySeries(history(), 'usdtryz2026').points, []);
});

test('a null yield stays a null point, never 0', () => {
  const series = contractHistorySeries(history(), 'USDTRYK2027');
  assert.equal(series.points.length, 6);
  assert.deepEqual(series.points[3], { date: '2026-11-17', value: null });
  assert.equal(series.leftOut, 2);
});

test('a symbol on only one archived day is one point: not enough to draw', () => {
  const series = contractHistorySeries(history(), 'USDTRYH2028');
  assert.deepEqual(series.points, [{ date: '2026-12-01', value: 31.76329614280926 }]);
  assert.equal(series.leftOut, 0);
  assert.equal(hasEnoughCloses(series), false);
  assert.equal(hasEnoughCloses(contractHistorySeries(history(), 'NOT-LISTED')), false);
});

test('a skipped malformed day is simply not a point', () => {
  const raw = rawFixture();
  raw.days[3].market.contracts[0].last = 'x'; // 13 Nov
  const series = contractHistorySeries(parseMarketHistory(raw, 'USDTRY'), 'USDTRYZ2026');
  assert.deepEqual(
    series.points.map((point) => point.date),
    ['2026-11-12', '2026-11-16', '2026-11-17', '2026-11-18', '2026-12-01'],
  );
});

// --- chart layout ---

test('draws the series with the published lowest and highest yield and the first and last session', () => {
  const series = contractHistorySeries(history(), 'USDTRYZ2026');
  const layout = historyLayout(series, YIELD_MEASURE, BOX);
  assert.equal(layout.points.length, 6);
  assert.deepEqual(commands(layout.path), ['M', 'L', 'L', 'L', 'L', 'L']);
  assert.deepEqual(
    layout.yLabels.map((label) => label.text),
    ['35.44%', '32.16%'],
  );
  assert.deepEqual(
    layout.xLabels.map((label) => label.text),
    ['12 Nov 2026', '1 Dec 2026'],
  );
  // Sessions are evenly spaced across the plot.
  assert.deepEqual(
    layout.points.map((point) => point.x),
    [60, 118, 176, 234, 292, 350],
  );
});

test('the line breaks at a null yield, which is never drawn or chosen as lowest or highest', () => {
  const series = contractHistorySeries(history(), 'USDTRYK2027');
  const layout = historyLayout(series, YIELD_MEASURE, BOX);
  assert.equal(layout.points.length, 5);
  assert.ok(layout.points.every((point) => point.date !== '2026-11-17'));
  assert.deepEqual(commands(layout.path), ['M', 'L', 'L', 'M', 'L']);
  assert.deepEqual(
    layout.yLabels.map((label) => label.text),
    ['33.42%', '32.02%'],
  );
  // The gap keeps its slot: 18 Nov sits two steps after 13 Nov's neighbour, not one.
  const x = layout.points.map((point) => point.x);
  assert.equal(x[3]! - x[2]!, 2 * (x[1]! - x[0]!));
});

test('labels use the device’s separators', () => {
  setNumberSeparators(TR);
  try {
    const series = contractHistorySeries(history(), 'USDTRYZ2026');
    assert.deepEqual(
      historyLayout(series, YIELD_MEASURE, BOX).yLabels.map((label) => label.text),
      ['35,44%', '32,16%'],
    );
    assert.match(historyAccessibilityLabel(series, YIELD_MEASURE), /lowest 32,16%, highest 35,44%$/);
  } finally {
    setNumberSeparators(DEFAULT_SEPARATORS);
  }
});

test('the widest y label is the longest formatted yield', () => {
  assert.equal(widestHistoryLabel(contractHistorySeries(history(), 'USDTRYZ2026'), YIELD_MEASURE), '35.44%'.length);
  assert.equal(widestHistoryLabel({ points: [], leftOut: 0 }, YIELD_MEASURE), 0);
});

// --- spoken summary ---

test('the spoken summary names the closes, the dates and the published lowest and highest yield', () => {
  assert.equal(
    historyAccessibilityLabel(contractHistorySeries(history(), 'USDTRYZ2026'), YIELD_MEASURE),
    'Annual yield at 6 closes from 12 Nov to 1 Dec 2026, lowest 32.16%, highest 35.44%',
  );
  assert.equal(
    historyAccessibilityLabel(contractHistorySeries(history(), 'USDTRYK2027'), YIELD_MEASURE),
    'Annual yield at 5 closes (1 more without a published yield) from 12 Nov to 1 Dec 2026, lowest 32.02%, highest 33.42%',
  );
});

test('the spoken summary writes both years across a new year, and handles flat, single and empty series', () => {
  const across: ContractHistorySeries = {
    points: [
      { date: '2026-12-31', value: 30 },
      { date: '2027-01-04', value: 31.5 },
    ],
    leftOut: 0,
  };
  assert.equal(
    historyAccessibilityLabel(across, YIELD_MEASURE),
    'Annual yield at 2 closes from 31 Dec 2026 to 4 Jan 2027, lowest 30.00%, highest 31.50%',
  );
  const flat: ContractHistorySeries = {
    points: [
      { date: '2026-12-01', value: 30 },
      { date: '2026-12-02', value: 30 },
    ],
    leftOut: 0,
  };
  assert.equal(historyAccessibilityLabel(flat, YIELD_MEASURE), 'Annual yield at 2 closes from 1 Dec to 2 Dec 2026, every one 30.00%');
  assert.equal(
    historyAccessibilityLabel(contractHistorySeries(history(), 'USDTRYH2028'), YIELD_MEASURE),
    'Annual yield at 1 close, 1 Dec 2026: 31.76%',
  );
  assert.equal(historyAccessibilityLabel({ points: [], leftOut: 0 }, YIELD_MEASURE), 'Annual yield: no archived closes.');
});

// --- read-out (touch and VoiceOver) ---

test('the read-out is the close\'s session date and its published annual yield, written as the board writes yields', () => {
  const readout = historyReadoutOf({ date: '2026-12-04', price: 35.43543236628539 }, YIELD_MEASURE);
  assert.equal(readout.text, '4 Dec 2026 · 35.44%');
  assert.equal(readout.accessibilityLabel, 'Annual yield on 4 Dec 2026: 35.44%');
  assert.equal(historyReadoutOf({ date: '2026-01-02', price: -1.5 }, YIELD_MEASURE).text, '2 Jan 2026 · -1.50%');
  assert.equal(HISTORY_READOUT_HINT, 'Tap the chart to read a close');
  assert.equal(HISTORY_STEP_HINT, 'Swipe up or down to read each close');
});

test('the read-out uses the device’s separators', () => {
  setNumberSeparators(TR);
  try {
    const readout = historyReadoutOf({ date: '2026-12-01', price: 35.43543236628539 }, YIELD_MEASURE);
    assert.equal(readout.text, '1 Dec 2026 · 35,44%');
    assert.equal(readout.accessibilityLabel, 'Annual yield on 1 Dec 2026: 35,44%');
  } finally {
    setNumberSeparators(DEFAULT_SEPARATORS);
  }
});

test('every drawn close reads its own archived yield, never a recalculated one', () => {
  const series = contractHistorySeries(history(), 'USDTRYZ2026');
  const layout = historyLayout(series, YIELD_MEASURE, BOX);
  assert.deepEqual(
    layout.points.map((point) => historyReadoutOf(point, YIELD_MEASURE).text),
    [
      '12 Nov 2026 · 34.12%',
      '13 Nov 2026 · 32.16%',
      '16 Nov 2026 · 33.92%',
      '17 Nov 2026 · 33.56%',
      '18 Nov 2026 · 34.87%',
      '1 Dec 2026 · 35.44%',
    ],
  );
  // The closes captured after midnight (10 and 11 Nov) are not selectable either.
  assert.deepEqual(selectableCloses(layout), series.points.map((point) => point.date));
});

test('a tap or swipe selects published closes only: a null yield is skipped and the ends clamp', () => {
  const series = contractHistorySeries(history(), 'USDTRYK2027');
  const layout = historyLayout(series, YIELD_MEASURE, BOX);
  const keys = selectableCloses(layout);
  assert.deepEqual(keys, ['2026-11-12', '2026-11-13', '2026-11-16', '2026-11-18', '2026-12-01']);
  assert.ok(!keys.includes('2026-11-17'));

  // A touch exactly where the null close would be picks a published neighbour (the earlier on a tie).
  const [, , before, after] = layout.points;
  const gapX = (before!.x + after!.x) / 2;
  assert.equal(nearestPointAt(layout, gapX)?.date, '2026-11-16');
  assert.equal(nearestPointAt(layout, gapX + 1)?.date, '2026-11-18');
  // Left or right of the plot: the first or last close.
  assert.equal(nearestPointAt(layout, 0)?.date, '2026-11-12');
  assert.equal(nearestPointAt(layout, BOX.width)?.date, '2026-12-01');

  // VoiceOver: the first increment starts at the first close, the first decrement at the last.
  assert.equal(keyAfterAction('increment', keys, null), '2026-11-12');
  assert.equal(keyAfterAction('decrement', keys, null), '2026-12-01');
  // Stepping across the null close skips it, both ways.
  assert.equal(keyAfterAction('increment', keys, '2026-11-16'), '2026-11-18');
  assert.equal(keyAfterAction('decrement', keys, '2026-11-18'), '2026-11-16');
  // And clamps at either end.
  assert.equal(keyAfterAction('increment', keys, '2026-12-01'), '2026-12-01');
  assert.equal(keyAfterAction('decrement', keys, '2026-11-12'), '2026-11-12');
});

// --- caption ---

test('the caption names the archive’s latest day, then the closes left out and a saved copy', () => {
  const h = history();
  assert.deepEqual(historyCaption(h, contractHistorySeries(h, 'USDTRYZ2026'), false), [
    "End-of-day closes from futuresyield's history archive, latest 1 Dec 2026.",
    "2 closes captured after midnight aren't shown.",
  ]);
  assert.deepEqual(historyCaption(h, contractHistorySeries(h, 'USDTRYH2028'), true), [
    "End-of-day closes from futuresyield's history archive, latest 1 Dec 2026.",
    HISTORY_SAVED_COPY,
  ]);
  assert.deepEqual(historyCaption(h, { points: [], leftOut: 1 }, false)[1], "1 close captured after midnight isn't shown.");
});

// --- price view ---

const PRICE = priceMeasure(4);

test('the section is "History", with a Yield/Price switch VoiceOver reads as "Yield history" and "Price history"', () => {
  assert.equal(HISTORY_HEADING, 'History');
  assert.deepEqual(HISTORY_SWITCH_LABELS, { yield: 'Yield history', price: 'Price history' });
  assert.equal(HISTORY_LOADING, 'Loading history');
  assert.equal(NOT_ENOUGH_CLOSES, 'Not enough archived closes yet.');
});

test('the price series has one point per archived day that lists the exact symbol, with its published last price, late-captured closes included', () => {
  const series = contractPriceSeries(history(), 'USDTRYZ2026');
  assert.deepEqual(series.points, [
    // 10 and 11 Nov were captured after midnight: left out of the yield view, kept here.
    { date: '2026-11-10', value: 52.222 },
    { date: '2026-11-11', value: 52.228 },
    { date: '2026-11-12', value: 52.272 },
    { date: '2026-11-13', value: 52.245 },
    { date: '2026-11-16', value: 52.229 },
    { date: '2026-11-17', value: 52.204 },
    { date: '2026-11-18', value: 52.232 },
    { date: '2026-12-01', value: 52.12 },
  ]);
  // Nothing is left out, so the caption has no "captured after midnight" line.
  assert.equal(series.leftOut, 0);
  assert.equal(hasEnoughCloses(series), true);
  const h = history();
  assert.deepEqual(historyCaption(h, contractPriceSeries(h, 'USDTRYZ2026'), false), [
    "End-of-day closes from futuresyield's history archive, latest 1 Dec 2026.",
  ]);
});

test('the price series matches the symbol exactly', () => {
  assert.deepEqual(contractPriceSeries(history(), 'USDTRYZ202').points, []);
  assert.deepEqual(contractPriceSeries(history(), 'usdtryz2026').points, []);
  assert.deepEqual(contractPriceSeries(history(), 'NOT-LISTED').points, []);
  // Another contract's prices are never mixed in.
  assert.ok(contractPriceSeries(history(), 'USDTRYK2027').points.every((point) => point.value === null || point.value >= 58.6));
});

test('a missing price is a gap, never 0, and is never drawn, labelled or selectable', () => {
  const series = contractPriceSeries(history(), 'USDTRYK2027');
  assert.equal(series.points.length, 8);
  assert.deepEqual(series.points[5], { date: '2026-11-17', value: null });
  const layout = historyLayout(series, PRICE, BOX);
  assert.equal(layout.points.length, 7);
  assert.deepEqual(commands(layout.path), ['M', 'L', 'L', 'L', 'L', 'M', 'L']);
  assert.ok(!selectableCloses(layout).includes('2026-11-17'));
  assert.deepEqual(
    layout.yLabels.map((label) => label.text),
    ['58.6510', '58.6000'],
  );
  assert.equal(
    historyAccessibilityLabel(series, PRICE),
    'Last price at 7 closes (1 more without a published price) from 10 Nov to 1 Dec 2026, lowest 58.6000, highest 58.6510',
  );

  // A non-finite price reads as a gap too.
  const raw = rawFixture();
  raw.days[7].market.contracts[0].last = null; // 1 Dec, USDTRYZ2026
  const withGap = contractPriceSeries(parseMarketHistory(raw, 'USDTRY'), 'USDTRYZ2026');
  assert.deepEqual(withGap.points.at(-1), { date: '2026-12-01', value: null });
});

test('prices are written with the archive’s latest price_digits, as the board writes them', () => {
  const h = history();
  assert.equal(historyPriceDigits(h), 4);
  const raw = rawFixture();
  raw.days[7].market.price_digits = 2; // the latest day
  const two = parseMarketHistory(raw, 'USDTRY');
  assert.equal(historyPriceDigits(two), 2);
  const { measure } = contractHistoryOf(two, 'USDTRYZ2026', 'price');
  assert.equal(measure.format(52.272), '52.27');
  assert.equal(historyPriceDigits({ market: 'USDTRY', days: [], skipped: 0 }), 2);

  // Grouping for large prices, e.g. gold.
  assert.equal(priceMeasure(2).format(6875), '6,875.00');
  setNumberSeparators(TR);
  try {
    assert.equal(priceMeasure(2).format(6875), '6.875,00');
    assert.equal(PRICE.format(52.12), '52,1200');
  } finally {
    setNumberSeparators(DEFAULT_SEPARATORS);
  }
});

test('the price chart is labelled with the lowest and highest published price and the first and last session', () => {
  const series = contractPriceSeries(history(), 'USDTRYZ2026');
  const layout = historyLayout(series, PRICE, BOX);
  assert.equal(layout.points.length, 8);
  assert.deepEqual(commands(layout.path), ['M', 'L', 'L', 'L', 'L', 'L', 'L', 'L']);
  assert.deepEqual(
    layout.yLabels.map((label) => label.text),
    ['52.2720', '52.1200'],
  );
  assert.deepEqual(
    layout.xLabels.map((label) => label.text),
    ['10 Nov 2026', '1 Dec 2026'],
  );
  assert.equal(widestHistoryLabel(series, PRICE), '52.2720'.length);
});

test('the price spoken summary and read-out name the last price', () => {
  assert.equal(
    historyAccessibilityLabel(contractPriceSeries(history(), 'USDTRYZ2026'), PRICE),
    'Last price at 8 closes from 10 Nov to 1 Dec 2026, lowest 52.1200, highest 52.2720',
  );
  assert.equal(
    historyAccessibilityLabel(contractPriceSeries(history(), 'USDTRYH2028'), PRICE),
    'Last price at 1 close, 1 Dec 2026: 73.3980',
  );
  assert.equal(historyAccessibilityLabel({ points: [], leftOut: 0 }, PRICE), 'Last price: no archived closes.');
  const readout = historyReadoutOf({ date: '2026-12-04', price: 52.12 }, PRICE);
  assert.equal(readout.text, '4 Dec 2026 · 52.1200');
  assert.equal(readout.accessibilityLabel, 'Last price on 4 Dec 2026: 52.1200');

  // Every drawn close reads its own published price.
  const layout = historyLayout(contractPriceSeries(history(), 'USDTRYZ2026'), PRICE, BOX);
  assert.deepEqual(
    layout.points.map((point) => historyReadoutOf(point, PRICE).text),
    [
      '10 Nov 2026 · 52.2220',
      '11 Nov 2026 · 52.2280',
      '12 Nov 2026 · 52.2720',
      '13 Nov 2026 · 52.2450',
      '16 Nov 2026 · 52.2290',
      '17 Nov 2026 · 52.2040',
      '18 Nov 2026 · 52.2320',
      '1 Dec 2026 · 52.1200',
    ],
  );
});

test('fewer than two published prices is not enough to draw', () => {
  assert.equal(hasEnoughCloses(contractPriceSeries(history(), 'USDTRYH2028')), false);
  const raw = rawFixture();
  for (const day of raw.days) {
    for (const contract of day.market.contracts) if (contract.symbol === 'USDTRYZ2026' && day.date !== '2026-11-13') contract.last = null;
  }
  const one = contractPriceSeries(parseMarketHistory(raw, 'USDTRY'), 'USDTRYZ2026');
  assert.equal(one.points.length, 8);
  assert.equal(hasEnoughCloses(one), false);
  // The yield view of the same contract still draws.
  assert.equal(hasEnoughCloses(contractHistorySeries(parseMarketHistory(raw, 'USDTRY'), 'USDTRYZ2026')), true);
});

test('stepping the price view skips a missing price and clamps at the ends', () => {
  const layout = historyLayout(contractPriceSeries(history(), 'USDTRYK2027'), PRICE, BOX);
  const keys = selectableCloses(layout);
  assert.equal(keyAfterAction('increment', keys, null), '2026-11-10');
  assert.equal(keyAfterAction('decrement', keys, null), '2026-12-01');
  assert.equal(keyAfterAction('increment', keys, '2026-11-16'), '2026-11-18');
  assert.equal(keyAfterAction('decrement', keys, '2026-11-18'), '2026-11-16');
  assert.equal(keyAfterAction('increment', keys, '2026-12-01'), '2026-12-01');
});

test('contractHistoryOf picks the series and measure for each view; the yield view is unchanged', () => {
  const h = history();
  const yieldView = contractHistoryOf(h, 'USDTRYZ2026', 'yield');
  assert.equal(yieldView.measure, YIELD_MEASURE);
  assert.deepEqual(yieldView.series, contractHistorySeries(h, 'USDTRYZ2026'));
  assert.equal(yieldView.series.leftOut, 2);
  const priceView = contractHistoryOf(h, 'USDTRYZ2026', 'price');
  assert.equal(priceView.measure.curve, 'price');
  assert.deepEqual(priceView.series, contractPriceSeries(h, 'USDTRYZ2026'));
});

// --- spot ---

const SPOT = spotMeasure(4);

test('the spot series has one point per readable archived day with its published spot.last, late-captured closes included', () => {
  const series = spotHistorySeries(history());
  assert.deepEqual(series.points, [
    // 10 and 11 Nov were captured after midnight (date ≠ market_date): kept, as in the price view.
    { date: '2026-11-10', value: 50.18234 },
    { date: '2026-11-11', value: 50.21106 },
    { date: '2026-11-12', value: 50.251960000000004 },
    { date: '2026-11-13', value: 50.36395 },
    { date: '2026-11-16', value: 50.381550000000004 },
    { date: '2026-11-17', value: 50.41443 },
    { date: '2026-11-18', value: 50.42352 },
    // The day's own `spot.last`, not its `spot.latest.last` (50.83203).
    { date: '2026-12-01', value: 50.83667 },
  ]);
  assert.equal(series.leftOut, 0);
  assert.equal(hasEnoughCloses(series), true);
  assert.deepEqual(spotHistoryOf(history()).series, series);
});

test('a skipped malformed day is not a spot point, and a non-finite spot is a gap, never 0', () => {
  const raw = rawFixture();
  raw.days[3].market.spot.last = 'x'; // 13 Nov: the whole day can't be read
  assert.ok(!spotHistorySeries(parseMarketHistory(raw, 'USDTRY')).points.some((point) => point.date === '2026-11-13'));

  const h = history();
  h.days[3]!.market.spot.last = Number.NaN; // 13 Nov
  h.days[5]!.market.spot.last = Number.POSITIVE_INFINITY; // 17 Nov
  const series = spotHistorySeries(h);
  assert.equal(series.points.length, 8);
  assert.deepEqual(series.points[3], { date: '2026-11-13', value: null });
  assert.deepEqual(series.points[5], { date: '2026-11-17', value: null });
  const layout = historyLayout(series, SPOT, BOX);
  assert.equal(layout.points.length, 6);
  // 16 Nov sits between the two gaps: an isolated point, drawn as its own dot.
  assert.deepEqual(commands(layout.path), ['M', 'L', 'L', 'M', 'M', 'L']);
  assert.deepEqual(layout.isolated.map((point) => point.date), ['2026-11-16']);
  const keys = selectableCloses(layout);
  assert.ok(!keys.includes('2026-11-13') && !keys.includes('2026-11-17'));
  // VoiceOver steps across both gaps.
  assert.equal(keyAfterAction('increment', keys, '2026-11-12'), '2026-11-16');
  assert.equal(keyAfterAction('increment', keys, '2026-11-16'), '2026-11-18');
  assert.equal(keyAfterAction('decrement', keys, '2026-11-18'), '2026-11-16');
  assert.equal(
    historyAccessibilityLabel(series, SPOT),
    'Spot at 6 closes (2 more without a published spot) from 10 Nov to 1 Dec 2026, lowest 50.1823, highest 50.8367',
  );

  // Fewer than two published values is not enough to draw.
  const one = history();
  for (const day of one.days.slice(1)) day.market.spot.last = Number.NaN;
  assert.equal(hasEnoughCloses(spotHistorySeries(one)), false);
  assert.equal(hasEnoughCloses(spotHistorySeries({ market: 'USDTRY', days: [], skipped: 0 })), false);
});

test('the spot chart is labelled with the lowest and highest published spot in the archive’s price_digits', () => {
  const { series, measure } = spotHistoryOf(history());
  assert.equal(measure.name, 'Spot');
  assert.equal(measure.curve, 'price');
  const layout = historyLayout(series, measure, BOX);
  assert.deepEqual(commands(layout.path), ['M', 'L', 'L', 'L', 'L', 'L', 'L', 'L']);
  assert.deepEqual(
    layout.yLabels.map((label) => label.text),
    ['50.8367', '50.1823'],
  );
  assert.deepEqual(
    layout.xLabels.map((label) => label.text),
    ['10 Nov 2026', '1 Dec 2026'],
  );
  assert.equal(widestHistoryLabel(series, measure), '50.8367'.length);

  // The latest day's price_digits, e.g. 2 for gold.
  const raw = rawFixture();
  raw.days[7].market.price_digits = 2;
  assert.equal(spotHistoryOf(parseMarketHistory(raw, 'USDTRY')).measure.format(50.83667), '50.84');
  assert.equal(spotMeasure(2).format(4123.456), '4,123.46');
  setNumberSeparators(TR);
  try {
    assert.equal(spotMeasure(2).format(4123.456), '4.123,46');
    assert.equal(
      historyAccessibilityLabel(series, measure),
      'Spot at 8 closes from 10 Nov to 1 Dec 2026, lowest 50,1823, highest 50,8367',
    );
    assert.equal(historyReadoutOf({ date: '2026-12-04', price: 51.2062 }, measure).text, '4 Dec 2026 · 51,2062');
  } finally {
    setNumberSeparators(DEFAULT_SEPARATORS);
  }
});

test('the spot spoken summary and read-out name the spot', () => {
  const { series, measure } = spotHistoryOf(history());
  assert.equal(
    historyAccessibilityLabel(series, measure),
    'Spot at 8 closes from 10 Nov to 1 Dec 2026, lowest 50.1823, highest 50.8367',
  );
  const readout = historyReadoutOf({ date: '2026-12-04', price: 51.2062 }, SPOT);
  assert.equal(readout.text, '4 Dec 2026 · 51.2062');
  assert.equal(readout.accessibilityLabel, 'Spot on 4 Dec 2026: 51.2062');
  const layout = historyLayout(series, measure, BOX);
  assert.deepEqual(
    layout.points.map((point) => historyReadoutOf(point, measure).text),
    [
      '10 Nov 2026 · 50.1823',
      '11 Nov 2026 · 50.2111',
      '12 Nov 2026 · 50.2520',
      '13 Nov 2026 · 50.3640',
      '16 Nov 2026 · 50.3816',
      '17 Nov 2026 · 50.4144',
      '18 Nov 2026 · 50.4235',
      '1 Dec 2026 · 50.8367',
    ],
  );
  const keys = selectableCloses(layout);
  assert.equal(keyAfterAction('increment', keys, null), '2026-11-10');
  assert.equal(keyAfterAction('decrement', keys, null), '2026-12-01');
  assert.equal(keyAfterAction('increment', keys, '2026-12-01'), '2026-12-01');
});

test('the spot caption calls the values futuresyield’s spot reference and names the latest session, then a saved copy', () => {
  const h = history();
  assert.deepEqual(spotHistoryCaption(h, false), [
    "futuresyield's spot reference at each end-of-day close, latest 1 Dec 2026.",
  ]);
  assert.deepEqual(spotHistoryCaption(h, true), [
    "futuresyield's spot reference at each end-of-day close, latest 1 Dec 2026.",
    HISTORY_SAVED_COPY,
  ]);
  assert.deepEqual(spotHistoryCaption({ market: 'USDTRY', days: [], skipped: 0 }, false), [
    "futuresyield's spot reference at each end-of-day close.",
  ]);
});

// --- load state ---

test('each market has its own load state, and the view follows it', () => {
  const h = history();
  let state = historiesReducer({}, { market: 'USDTRY', action: { type: 'cache-read', cached: null } });
  assert.deepEqual(historyViewOf(state.USDTRY), { kind: 'loading' });
  assert.equal(state.EURTRY, undefined);
  assert.deepEqual(historyViewOf(undefined), { kind: 'loading' });

  state = historiesReducer(state, { market: 'USDTRY', action: { type: 'refresh-started' } });
  assert.deepEqual(historyViewOf(state.USDTRY), { kind: 'loading' });

  // Failed with nothing saved: unavailable; "Try again" shows the spinner again.
  const error = new NetworkError('offline');
  const failed = historiesReducer(state, { market: 'USDTRY', action: { type: 'refresh-failed', error } });
  assert.deepEqual(historyViewOf(failed.USDTRY), { kind: 'unavailable' });
  const retrying = historiesReducer(failed, { market: 'USDTRY', action: { type: 'refresh-started' } });
  assert.deepEqual(historyViewOf(retrying.USDTRY), { kind: 'loading' });

  // Succeeded: ready; a later failure keeps it, as a saved copy.
  const ready = historiesReducer(state, { market: 'USDTRY', action: { type: 'refresh-succeeded', snapshot: h } });
  assert.deepEqual(historyViewOf(ready.USDTRY), { kind: 'ready', history: h, savedCopy: false });
  const stale = historiesReducer(ready, { market: 'USDTRY', action: { type: 'refresh-failed', error } });
  assert.deepEqual(historyViewOf(stale.USDTRY), { kind: 'ready', history: h, savedCopy: true });

  // From the cache, then offline: the saved copy.
  let cached = historiesReducer({}, {
    market: 'USDTRY',
    action: { type: 'cache-read', cached: { snapshot: h, savedAt: '2026-12-01T20:00:00Z' } },
  });
  cached = historiesReducer(cached, { market: 'USDTRY', action: { type: 'refresh-failed', error } });
  assert.deepEqual(historyViewOf(cached.USDTRY), { kind: 'ready', history: h, savedCopy: true });
  assert.deepEqual(historyViewOf({ ...initialLoadState }), { kind: 'loading' });
});
