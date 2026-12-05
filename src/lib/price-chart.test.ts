import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { parseFundsSnapshot, type Fund, type PricePoint } from '../data/funds/schema.ts';
import { formatPublishedNumber } from './fund-detail.ts';
import {
  formatChartDate,
  hasEnoughPrices,
  NOT_ENOUGH_PRICES,
  PRICE_READOUT_HINT,
  priceChartAccessibilityLabel,
  priceChartLayout,
  priceReadoutOf,
  widestPriceLabel,
  type PlacedPrice,
} from './price-chart.ts';
import { MIN_LABEL_GAP } from './scale.ts';
import { DEFAULT_SEPARATORS, setNumberSeparators } from './separators.ts';

function fundOf(code: string): Fund {
  const url = new URL('../data/funds/fixtures/funds.trimmed.json', import.meta.url);
  const fund = parseFundsSnapshot(JSON.parse(readFileSync(url, 'utf8'))).funds.find((f) => f.code === code);
  if (fund === undefined) throw new Error(`The fixture has no fund ${code}`);
  return fund;
}

/** `,` for decimals and `.` for grouping, as a device set to a Turkish region writes numbers. */
const TR = { decimal: ',', grouping: '.' };

/** Runs `check` with `separators` set as the device's, then restores the default. */
function withSeparators(separators: { decimal: string; grouping: string }, check: () => void): void {
  setNumberSeparators(separators);
  try {
    check();
  } finally {
    setNumberSeparators(DEFAULT_SEPARATORS);
  }
}

const BOX = { width: 360, height: 160, padding: { top: 10, right: 10, bottom: 24, left: 70 } };

/** A series on consecutive December days, e.g. `series(1, null, 3)`. */
function series(...prices: Array<number | null>): PricePoint[] {
  return prices.map((price, i) => ({ date: `2026-12-${String(i + 1).padStart(2, '0')}`, price }));
}

/** The commands of an `M … L …` path, e.g. `['M', 'L', 'M']`. */
function commands(path: string): string[] {
  return [...path.matchAll(/([ML])(-?[\d.]+) (-?[\d.]+)/g)].map((m) => m[1] as string);
}

// --- dates ---

test('formatChartDate reads a published date as day, month and year, with no time zone', () => {
  assert.equal(formatChartDate('2026-06-05'), '5 Jun 2026');
  assert.equal(formatChartDate('2026-12-31'), '31 Dec 2026');
  assert.equal(formatChartDate('2026-01-01'), '1 Jan 2026');
  // Anything else is shown as published.
  assert.equal(formatChartDate('2026-13-01'), '2026-13-01');
  assert.equal(formatChartDate('yesterday'), 'yesterday');
});

// --- layout ---

test('places every fixture price of AAL from the first to the last date, labelled as published', () => {
  const fund = fundOf('AAL');
  const layout = priceChartLayout(fund.priceHistory, BOX);
  assert.equal(layout.points.length, 5);
  assert.deepEqual(commands(layout.path), ['M', 'L', 'L', 'L', 'L']);
  assert.deepEqual(layout.isolated, []);
  // Trading days are evenly spaced across the plot.
  assert.deepEqual(
    layout.points.map((p) => p.x),
    [70, 140, 210, 280, 350],
  );
  // Prices rise, so each point is higher (smaller y) than the one before.
  for (let i = 1; i < layout.points.length; i++) {
    assert.ok((layout.points[i]?.y as number) < (layout.points[i - 1]?.y as number));
  }
  for (const point of layout.points) {
    assert.ok(point.y >= layout.plot.top && point.y <= layout.plot.top + layout.plot.height);
  }
  assert.deepEqual(
    layout.yLabels.map((label) => label.text),
    ['3.803447', '3.784365'],
  );
  assert.deepEqual(
    layout.xLabels.map((label) => [label.text, label.x]),
    [
      ['27 Nov 2026', 70],
      ['3 Dec 2026', 350],
    ],
  );
  const domain = layout.yDomain as { min: number; max: number };
  assert.ok(domain.min <= 3.784365 && domain.max >= 3.803447);
  assert.ok(layout.yTicks.length >= 2);
});

test('a missing price inside the range breaks the line: no point and a new M after it', () => {
  const layout = priceChartLayout(series(1, 2, null, 4, 5), BOX);
  assert.deepEqual(
    layout.points.map((p) => p.index),
    [0, 1, 3, 4],
  );
  assert.deepEqual(commands(layout.path), ['M', 'L', 'M', 'L']);
  // The gap keeps its slot on the x axis.
  assert.deepEqual(
    layout.points.map((p) => p.x),
    [70, 140, 280, 350],
  );
  assert.deepEqual(layout.isolated, []);
  // Never drawn as 0: the lowest label is the lowest published price.
  assert.deepEqual(
    layout.yLabels.map((label) => label.value),
    [5, 1],
  );
});

test('a published price between two gaps is kept as an isolated point', () => {
  const layout = priceChartLayout(series(1, null, 3, null, 5, 6), BOX);
  assert.deepEqual(commands(layout.path), ['M', 'M', 'M', 'L']);
  assert.deepEqual(
    layout.isolated.map((p) => p.index),
    [0, 2],
  );
});

test('missing prices before the first or after the last published one are left out of the range', () => {
  // AES's last price is null in the fixture.
  const aes = priceChartLayout(fundOf('AES').priceHistory, BOX);
  assert.equal(aes.points.length, 4);
  assert.deepEqual(commands(aes.path), ['M', 'L', 'L', 'L']);
  assert.deepEqual(
    aes.xLabels.map((label) => [label.text, label.x]),
    [
      ['27 Nov 2026', 70],
      ['2 Dec 2026', 350],
    ],
  );
  const padded = priceChartLayout(series(null, 2, 3, null), BOX);
  assert.deepEqual(
    padded.points.map((p) => p.x),
    [70, 350],
  );
  assert.deepEqual(commands(padded.path), ['M', 'L']);
});

test('one published price sits in the middle with one label of each kind', () => {
  const layout = priceChartLayout(series(null, 2.5, null), BOX);
  assert.equal(layout.points.length, 1);
  assert.equal(layout.points[0]?.x, 70 + 280 / 2);
  assert.equal(layout.isolated.length, 1);
  assert.deepEqual(
    layout.yLabels.map((label) => label.text),
    ['2.5'],
  );
  assert.deepEqual(
    layout.xLabels.map((label) => label.text),
    ['2 Dec 2026'],
  );
});

test('equal prices draw a flat line in the middle of a small range with one price label', () => {
  const layout = priceChartLayout(series(1.07753, 1.07753, 1.07753), BOX);
  const ys = new Set(layout.points.map((p) => p.y));
  assert.equal(ys.size, 1);
  const y = [...ys][0] as number;
  const middle = layout.plot.top + layout.plot.height / 2;
  assert.ok(Math.abs(y - middle) < layout.plot.height * 0.2, `${y} is near ${middle}`);
  assert.deepEqual(
    layout.yLabels.map((label) => label.text),
    ['1.07753'],
  );
  const domain = layout.yDomain as { min: number; max: number };
  assert.ok(domain.max - domain.min < 0.1, 'the range is about 1% of the price, not 1 TRY');
});

test('equal prices at 0 still get a non-empty range', () => {
  const layout = priceChartLayout(series(0, 0), BOX);
  const domain = layout.yDomain as { min: number; max: number };
  assert.ok(domain.max > domain.min);
  assert.ok(layout.points.every((p) => Number.isFinite(p.y)));
});

test('close lowest and highest labels are pushed apart so they cannot overlap', () => {
  const layout = priceChartLayout(series(10, 10.001, 50), { ...BOX, height: 60 });
  const [high, low] = layout.yLabels;
  assert.ok((low?.y as number) - (high?.y as number) >= MIN_LABEL_GAP - 0.01);
  const near = priceChartLayout(series(100, 100.5), BOX);
  assert.ok((near.yLabels[1]?.y as number) - (near.yLabels[0]?.y as number) >= MIN_LABEL_GAP - 0.01);
});

test('a wider label gap pushes the lowest and highest labels further apart', () => {
  const layout = priceChartLayout(series(100, 100.5), { ...BOX, labelGap: 21 });
  assert.ok((layout.yLabels[1]?.y as number) - (layout.yLabels[0]?.y as number) >= 21 - 0.01);
});

test('no published price gives an empty layout', () => {
  for (const empty of [[], series(null, null)]) {
    const layout = priceChartLayout(empty, BOX);
    assert.equal(layout.path, '');
    assert.deepEqual(layout.points, []);
    assert.equal(layout.yDomain, null);
    assert.deepEqual(layout.yLabels, []);
    assert.deepEqual(layout.xLabels, []);
  }
});

test('hasEnoughPrices needs two published prices', () => {
  assert.equal(hasEnoughPrices([]), false);
  assert.equal(hasEnoughPrices(series(1)), false);
  assert.equal(hasEnoughPrices(series(1, null, null)), false);
  assert.equal(hasEnoughPrices(series(1, null, 2)), true);
  assert.equal(hasEnoughPrices(fundOf('AAL').priceHistory), true);
  assert.equal(NOT_ENOUGH_PRICES, 'Not enough published prices to draw a chart.');
});

test('widestPriceLabel counts the longer of the lowest and highest price text', () => {
  assert.equal(widestPriceLabel([]), 0);
  assert.equal(widestPriceLabel(series(3.8, 1097.123456)), formatPublishedNumber(1097.123456).length);
});

// --- spoken summary ---

test('the spoken summary has the day count, date range and lowest and highest price with their dates', () => {
  assert.equal(
    priceChartAccessibilityLabel(fundOf('AAL').priceHistory),
    'Price history, 5 trading days from 27 Nov 2026 to 3 Dec 2026: lowest 3.784365 on 27 Nov 2026, highest 3.803447 on 3 Dec 2026.',
  );
  // DHV falls: its lowest is the last day.
  assert.equal(
    priceChartAccessibilityLabel(fundOf('DHV').priceHistory),
    'Price history, 5 trading days from 27 Nov 2026 to 3 Dec 2026: lowest 2.070034 on 3 Dec 2026, highest 2.099644 on 27 Nov 2026.',
  );
});

test('the spoken summary counts only published prices and says when some are missing', () => {
  assert.equal(
    priceChartAccessibilityLabel(fundOf('AES').priceHistory),
    'Price history, 4 trading days from 27 Nov 2026 to 2 Dec 2026: lowest 0.200535 on 27 Nov 2026, highest 0.205584 on 1 Dec 2026.',
  );
  assert.equal(
    priceChartAccessibilityLabel(series(1, null, 3)),
    'Price history, 2 published prices over 3 trading days from 1 Dec 2026 to 3 Dec 2026: lowest 1 on 1 Dec 2026, highest 3 on 3 Dec 2026.',
  );
});

test('the spoken summary for one, none or equal prices', () => {
  assert.equal(priceChartAccessibilityLabel([]), 'Price history: no published prices.');
  assert.equal(priceChartAccessibilityLabel(series(null)), 'Price history: no published prices.');
  assert.equal(priceChartAccessibilityLabel(series(null, 1234.5)), 'Price history, 1 trading day: 1,234.5 on 2 Dec 2026.');
  assert.equal(
    priceChartAccessibilityLabel(series(2, 2)),
    'Price history, 2 trading days from 1 Dec 2026 to 2 Dec 2026: every published price 2.',
  );
  // A repeated lowest or highest is spoken with its first date.
  assert.equal(
    priceChartAccessibilityLabel(series(1, 3, 1, 3)),
    'Price history, 4 trading days from 1 Dec 2026 to 4 Dec 2026: lowest 1 on 1 Dec 2026, highest 3 on 2 Dec 2026.',
  );
});

// --- touch read-out ---

test('the read-out hint asks for a tap on the chart', () => {
  assert.equal(PRICE_READOUT_HINT, 'Tap the chart to read a price');
});

test('priceReadoutOf shows the published date and price with every published digit', () => {
  const readout = priceReadoutOf({ date: '2026-12-04', price: 3.801234 });
  assert.equal(readout.text, '4 Dec 2026 · 3.801234');
  assert.equal(readout.accessibilityLabel, 'Price on 4 Dec 2026: 3.801234');
  // Large prices keep their grouping and every decimal; trailing digits are never rounded.
  assert.equal(priceReadoutOf({ date: '2026-06-05', price: 12345.6789012 }).text, '5 Jun 2026 · 12,345.6789012');
  assert.equal(priceReadoutOf({ date: '2026-01-01', price: 1 }).text, '1 Jan 2026 · 1');
  // A date the chart can't read is shown as published.
  assert.equal(priceReadoutOf({ date: 'yesterday', price: 2.5 }).accessibilityLabel, 'Price on yesterday: 2.5');
});

test('priceReadoutOf matches the chart\'s labels and latest price for every fixture day', () => {
  const fund = fundOf('AAL');
  const layout = priceChartLayout(fund.priceHistory, BOX);
  for (const point of layout.points) {
    assert.equal(priceReadoutOf(point).text, `${formatChartDate(point.date)} · ${formatPublishedNumber(point.price)}`);
  }
  const last = layout.points[layout.points.length - 1];
  assert.equal(priceReadoutOf(last as PlacedPrice).text, '3 Dec 2026 · 3.803447');
});

test('the price chart\'s labels, read-out and VoiceOver label use the separators set for the device', () => {
  const fund = fundOf('AAL');
  withSeparators(TR, () => {
    const layout = priceChartLayout(fund.priceHistory, BOX);
    for (const label of layout.yLabels) assert.equal(label.text, formatPublishedNumber(label.value, TR));
    const last = layout.points[layout.points.length - 1] as PlacedPrice;
    assert.equal(priceReadoutOf(last).text, '3 Dec 2026 · 3,803447');
    assert.equal(priceReadoutOf(last).accessibilityLabel, 'Price on 3 Dec 2026: 3,803447');
    assert.equal(priceReadoutOf({ date: '2026-06-05', price: 12345.6789012 }).text, '5 Jun 2026 · 12.345,6789012');
    assert.equal(priceReadoutOf({ date: '2026-06-05', price: -0.5 }).text, '5 Jun 2026 · -0,5');
    const sentence = priceChartAccessibilityLabel(fund.priceHistory);
    assert.match(sentence, /highest 3,803447 on 3 Dec 2026\.$/);
    assert.doesNotMatch(sentence, /\d\.\d/);
    assert.equal(priceChartAccessibilityLabel(series(2.5, 2.5)), 'Price history, 2 trading days from 1 Dec 2026 to 2 Dec 2026: every published price 2,5.');
    assert.equal(widestPriceLabel(series(3.8, 1097.123456)), '1.097,123456'.length);
  });
  assert.equal(priceReadoutOf({ date: '2026-12-03', price: 3.803447 }).text, '3 Dec 2026 · 3.803447');
});
