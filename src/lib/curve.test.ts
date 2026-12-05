import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { parseMarketSnapshot, type Contract, type Market, type MarketSnapshot } from '../data/market/schema.ts';
import { formatPercent } from './format.ts';
import { DEFAULT_SEPARATORS, setNumberSeparators } from './separators.ts';
import {
  curveAccessibilityLabel,
  curveLayout,
  curvePointsOf,
  curveReadoutOf,
  MIN_LABEL_GAP,
  nearestPointAt,
  niceStep,
  widestCurveLabel,
  type CurvePoint,
  type PlacedPoint,
} from './curve.ts';

function fixture(): MarketSnapshot {
  const url = new URL('../data/market/fixtures/market.v4.json', import.meta.url);
  return parseMarketSnapshot(JSON.parse(readFileSync(url, 'utf8')));
}

function marketOf(key: string): Market {
  return fixture().markets[key] as Market;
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

const BOX = { width: 360, height: 160, padding: { top: 12, right: 16, bottom: 24, left: 60 } };

function point(days: number, yieldPercent: number, symbol = `C${days}`): CurvePoint {
  return { symbol, days, yieldPercent };
}

/** Every x/y pair in an `M … L …` path. */
function pathPairs(path: string): Array<[number, number]> {
  return [...path.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
}

// --- point selection ---

test('every fixture market gives one point per available contract with a yield, in maturity order', () => {
  for (const [key, count] of [
    ['USDTRY', 16],
    ['EURTRY', 4],
    ['XAUTRY', 3],
  ] as const) {
    const market = marketOf(key);
    const points = curvePointsOf(market);
    assert.equal(points.length, count, key);
    const days = points.map((p) => p.days);
    assert.deepEqual(days, [...days].sort((a, b) => a - b), `${key} sorted`);
    // Values are taken exactly as published.
    for (const p of points) {
      const contract = market.contracts.find((c) => c.symbol === p.symbol) as Contract;
      assert.equal(p.days, contract.daysToMaturity);
      assert.equal(p.yieldPercent, contract.annualizedYieldPercent);
    }
  }
});

test('leaves out contracts without a yield or not available, never drawing them as zero', () => {
  const market = marketOf('USDTRY');
  const [first, second, third, fourth, ...rest] = market.contracts as [Contract, Contract, Contract, Contract];
  const edited: Market = {
    ...market,
    contracts: [
      { ...first, annualizedYieldPercent: null },
      { ...second, status: 'unavailable' },
      { ...third, status: 'halted' },
      { ...fourth, daysToMaturity: null as unknown as number },
      ...rest,
    ],
  };
  const points = curvePointsOf(edited);
  assert.equal(points.length, 12);
  assert.ok(!points.some((p) => [first, second, third, fourth].some((c) => c.symbol === p.symbol)));
  assert.ok(!points.some((p) => p.yieldPercent === 0));
});

test('sorts by days even when the file lists contracts out of order', () => {
  const market = marketOf('XAUTRY');
  const points = curvePointsOf({ ...market, contracts: [...market.contracts].reverse() });
  assert.deepEqual(
    points.map((p) => p.days),
    [30, 87, 150],
  );
});

test('an empty market has no points', () => {
  assert.deepEqual(curvePointsOf({ ...marketOf('USDTRY'), contracts: [] }), []);
});

// --- scaling ---

test('niceStep rounds up to 1, 2 or 5 times a power of ten', () => {
  assert.equal(niceStep(1.29), 2);
  assert.equal(niceStep(0.3), 0.5);
  assert.equal(niceStep(2), 2);
  assert.equal(niceStep(6), 10);
  assert.equal(niceStep(0.07), 0.1);
  assert.equal(niceStep(0), 1);
});

test('fixture curves fit the box, with a padded y range of round ticks around the published values', () => {
  for (const key of ['USDTRY', 'EURTRY', 'XAUTRY']) {
    const points = curvePointsOf(marketOf(key));
    const layout = curveLayout(points, BOX);
    const yields = points.map((p) => p.yieldPercent);
    const min = Math.min(...yields);
    const max = Math.max(...yields);
    assert.ok(layout.yDomain !== null);
    assert.ok(layout.yDomain.min < min && layout.yDomain.max > max, `${key} headroom`);
    assert.ok(layout.yTicks.length >= 3 && layout.yTicks.length <= 7, `${key} tick count ${layout.yTicks.length}`);
    assert.equal(layout.yTicks[0]?.value, layout.yDomain.min);
    assert.equal(layout.yTicks.at(-1)?.value, layout.yDomain.max);
    for (const p of layout.points) {
      assert.ok(p.x >= 60 && p.x <= 344, `${key} x ${p.x}`);
      assert.ok(p.y >= 12 && p.y <= 136, `${key} y ${p.y}`);
    }
    // First maturity at the left edge, last at the right.
    assert.equal(layout.points[0]?.x, 60);
    assert.equal(layout.points.at(-1)?.x, 344);
    // Higher yield is higher on screen.
    const top = layout.points.reduce((a, b) => (b.y < a.y ? b : a));
    assert.equal(top.yieldPercent, max);
  }
});

test('USD/TRY: ticks are 30 to 38 in steps of 2, labels are the published min and max', () => {
  const layout = curveLayout(curvePointsOf(marketOf('USDTRY')), BOX);
  assert.deepEqual(layout.yDomain, { min: 30, max: 38 });
  assert.deepEqual(
    layout.yTicks.map((t) => t.value),
    [30, 32, 34, 36, 38],
  );
  assert.equal(layout.yTicks[0]?.position, 136);
  assert.equal(layout.yTicks.at(-1)?.position, 12);
  assert.deepEqual(
    layout.yLabels.map((l) => l.text),
    ['35.70%', '31.40%'],
  );
  assert.deepEqual(
    layout.xLabels.map((l) => [l.text, l.x]),
    [
      ['30 days', 60],
      ['486 days', 344],
    ],
  );
});

test('axis labels show min/max as formatPercent does, for every market', () => {
  for (const key of ['USDTRY', 'EURTRY', 'XAUTRY']) {
    const points = curvePointsOf(marketOf(key));
    const yields = points.map((p) => p.yieldPercent);
    const layout = curveLayout(points, BOX);
    assert.deepEqual(
      layout.yLabels.map((l) => l.text),
      [formatPercent(Math.max(...yields)), formatPercent(Math.min(...yields))],
    );
    assert.ok((layout.yLabels[1]?.y ?? 0) - (layout.yLabels[0]?.y ?? 0) >= MIN_LABEL_GAP);
  }
});

test('a nearly flat curve fills only a small part of the height', () => {
  const layout = curveLayout([point(30, 35.0), point(90, 35.04), point(180, 35.02)], BOX);
  const ys = layout.points.map((p) => p.y);
  const spread = Math.max(...ys) - Math.min(...ys);
  assert.ok(spread < 124 * 0.1, `spread ${spread}`);
  // The min and max labels are pushed apart so they don't overlap.
  assert.equal(layout.yLabels.length, 2);
  assert.ok((layout.yLabels[1]?.y ?? 0) - (layout.yLabels[0]?.y ?? 0) >= MIN_LABEL_GAP);
});

test('larger labels are pushed further apart when the layout asks for a wider gap', () => {
  const flat = [point(30, 35.0), point(90, 35.04), point(180, 35.02)];
  const layout = curveLayout(flat, { ...BOX, labelGap: 21 });
  const gap = (layout.yLabels[1]?.y ?? 0) - (layout.yLabels[0]?.y ?? 0);
  assert.ok(gap >= 21 - 0.01, `gap ${gap}`);
  // Without one, the default gap.
  const base = curveLayout(flat, BOX);
  assert.ok(gap > (base.yLabels[1]?.y ?? 0) - (base.yLabels[0]?.y ?? 0));
});

test('all-equal yields draw a level line in the middle with a single y label', () => {
  const layout = curveLayout([point(30, 40), point(60, 40), point(90, 40)], BOX);
  const ys = new Set(layout.points.map((p) => p.y));
  assert.equal(ys.size, 1);
  const y = [...ys][0] as number;
  assert.ok(Math.abs(y - (12 + 124 / 2)) < 1, `y ${y}`);
  assert.deepEqual(layout.yLabels.map((l) => l.text), ['40.00%']);
  assert.ok(layout.yDomain !== null && layout.yDomain.min < 40 && layout.yDomain.max > 40);
});

test('negative yields scale and tick correctly', () => {
  const layout = curveLayout([point(30, -2.5), point(60, 1.25), point(120, -0.4)], BOX);
  assert.ok(layout.yDomain !== null);
  assert.ok(layout.yDomain.min <= -2.5 && layout.yDomain.max >= 1.25);
  assert.ok(layout.yTicks.some((t) => t.value === 0));
  assert.ok(!layout.yTicks.some((t) => Object.is(t.value, -0)));
  const [a, b, c] = layout.points as [PlacedPoint, PlacedPoint, PlacedPoint];
  assert.ok(b.y < c.y && c.y < a.y);
  assert.deepEqual(layout.yLabels.map((l) => l.text), ['1.25%', '-2.50%']);
});

test('ticks carry no floating-point noise', () => {
  const layout = curveLayout([point(30, 0.12), point(60, 0.31)], BOX);
  for (const tick of layout.yTicks) {
    assert.equal(tick.value, Number(tick.value.toFixed(6)), String(tick.value));
  }
});

test('zero points: no path, no ticks, no labels', () => {
  const layout = curveLayout([], BOX);
  assert.equal(layout.path, '');
  assert.equal(layout.yDomain, null);
  assert.deepEqual(layout.points, []);
  assert.deepEqual(layout.yTicks, []);
  assert.deepEqual(layout.yLabels, []);
  assert.deepEqual(layout.xLabels, []);
});

test('one point sits in the middle with one x label and a one-command path', () => {
  const layout = curveLayout([point(45, 33.3)], BOX);
  assert.equal(layout.points.length, 1);
  assert.equal(layout.points[0]?.x, 60 + 284 / 2);
  assert.equal(layout.path, `M${layout.points[0]?.x} ${layout.points[0]?.y}`);
  assert.deepEqual(layout.xLabels.map((l) => l.text), ['45 days']);
  assert.deepEqual(layout.yLabels.map((l) => l.text), ['33.30%']);
});

test('two points span the full width, one at each edge', () => {
  const layout = curveLayout([point(90, 30), point(30, 34)], BOX);
  assert.deepEqual(
    layout.points.map((p) => [p.days, p.x]),
    [
      [30, 60],
      [90, 344],
    ],
  );
  assert.equal(pathPairs(layout.path).length, 2);
  assert.match(layout.path, /^M[\d.]+ [\d.]+ L[\d.]+ [\d.]+$/);
});

test('a numeric padding applies to every side, and a box smaller than the padding does not go negative', () => {
  const layout = curveLayout([point(30, 1), point(60, 2)], { width: 100, height: 80, padding: 10 });
  assert.deepEqual(layout.plot, { left: 10, top: 10, width: 80, height: 60 });
  const tiny = curveLayout([point(30, 1), point(60, 2)], { width: 10, height: 10, padding: 20 });
  assert.equal(tiny.plot.width, 0);
  assert.equal(tiny.plot.height, 0);
});

// --- path ---

test('the path has one point per eligible contract, in order, matching the placed points', () => {
  for (const [key, count] of [
    ['USDTRY', 16],
    ['EURTRY', 4],
    ['XAUTRY', 3],
  ] as const) {
    const layout = curveLayout(curvePointsOf(marketOf(key)), BOX);
    const pairs = pathPairs(layout.path);
    assert.equal(pairs.length, count, key);
    assert.ok(layout.path.startsWith('M'));
    assert.equal((layout.path.match(/L/g) ?? []).length, count - 1);
    assert.deepEqual(
      pairs,
      layout.points.map((p) => [p.x, p.y]),
    );
  }
});

// --- accessibility ---

test('reads each fixture curve as one sentence with the published values', () => {
  const expected: Record<string, string> = {
    USDTRY:
      'USD/TRY implied annual yield curve, 16 contracts, from 35.44% at 30 days to 31.77% at 486 days, ' +
      'lowest 31.40%, highest 35.70%.',
    EURTRY:
      'EUR/TRY implied annual yield curve, 4 contracts, from 39.49% at 30 days to 34.29% at 395 days, ' +
      'lowest 34.29%, highest 40.38%.',
    XAUTRY:
      'XAU/TRY implied annual yield curve, 3 contracts, from 56.00% at 30 days to 45.65% at 150 days, ' +
      'lowest 45.65%, highest 56.00%.',
  };
  for (const [key, sentence] of Object.entries(expected)) {
    const market = marketOf(key);
    assert.equal(curveAccessibilityLabel(market, curvePointsOf(market)), sentence);
  }
});

test('reads an empty or one-point curve', () => {
  const market = marketOf('USDTRY');
  assert.equal(
    curveAccessibilityLabel(market, []),
    'USD/TRY implied annual yield curve: no contracts with a published yield.',
  );
  assert.equal(
    curveAccessibilityLabel(market, [point(1, 35.5)]),
    'USD/TRY implied annual yield curve, 1 contract, 35.50% at 1 day.',
  );
});

// --- touch read-out ---

/** A layout with points at the given x positions, in that (curve) order. */
function placedAt(...xs: number[]): { points: PlacedPoint[] } {
  return { points: xs.map((x, i) => ({ ...point(30 * (i + 1), 30 + i, `P${i}`), x, y: 50 })) };
}

test('nearestPointAt picks the first, last and a middle point at their own x', () => {
  const layout = placedAt(60, 120, 200, 344);
  assert.equal(nearestPointAt(layout, 60)?.symbol, 'P0');
  assert.equal(nearestPointAt(layout, 200)?.symbol, 'P2');
  assert.equal(nearestPointAt(layout, 344)?.symbol, 'P3');
});

test('nearestPointAt picks the closer of two points between them', () => {
  const layout = placedAt(60, 120, 200, 344);
  assert.equal(nearestPointAt(layout, 89)?.symbol, 'P0');
  assert.equal(nearestPointAt(layout, 91)?.symbol, 'P1');
  assert.equal(nearestPointAt(layout, 159)?.symbol, 'P1');
  assert.equal(nearestPointAt(layout, 161.5)?.symbol, 'P2');
});

test('nearestPointAt resolves ties to the earlier point in the curve order', () => {
  // Halfway between two points.
  assert.equal(nearestPointAt(placedAt(60, 120, 200), 90)?.symbol, 'P0');
  assert.equal(nearestPointAt(placedAt(60, 120, 200), 160)?.symbol, 'P1');
  // Several contracts at the same maturity share an x: the first always wins.
  const same = placedAt(60, 150, 150, 150, 300);
  for (const x of [140, 150, 160]) assert.equal(nearestPointAt(same, x)?.symbol, 'P1');
});

test('nearestPointAt gives the first or last point for touches outside the plot', () => {
  const layout = placedAt(60, 120, 344);
  assert.equal(nearestPointAt(layout, 0)?.symbol, 'P0');
  assert.equal(nearestPointAt(layout, -40)?.symbol, 'P0');
  assert.equal(nearestPointAt(layout, 360)?.symbol, 'P2');
  assert.equal(nearestPointAt(layout, 10_000)?.symbol, 'P2');
});

test('nearestPointAt with one point always gives it, and with none gives null', () => {
  for (const x of [-10, 0, 180, 999]) assert.equal(nearestPointAt(placedAt(180), x)?.symbol, 'P0');
  assert.equal(nearestPointAt({ points: [] }, 100), null);
});

test('nearestPointAt finds every fixture contract at its placed x', () => {
  for (const key of ['USDTRY', 'EURTRY', 'XAUTRY']) {
    const layout = curveLayout(curvePointsOf(marketOf(key)), BOX);
    const xs = new Set<number>();
    for (const placed of layout.points) {
      const found = nearestPointAt(layout, placed.x) as PlacedPoint;
      // A contract sharing an x with an earlier one resolves to that earlier one.
      if (xs.has(placed.x)) assert.equal(found.x, placed.x);
      else assert.equal(found.symbol, placed.symbol, `${key} ${placed.symbol}`);
      xs.add(placed.x);
    }
  }
});

test('curveReadoutOf shows the symbol, annual yield and days to maturity as the rows format them', () => {
  const market = marketOf('USDTRY');
  const [first] = curvePointsOf(market) as [CurvePoint];
  const readout = curveReadoutOf(market, first);
  assert.equal(readout.text, 'USDTRYZ2026 · 35.44% · 30 days');
  assert.equal(readout.accessibilityLabel, 'USD/TRY USDTRYZ2026: annual yield 35.44%, 30 days to maturity');

  for (const key of ['USDTRY', 'EURTRY', 'XAUTRY']) {
    const m = marketOf(key);
    for (const p of curvePointsOf(m)) {
      const contract = m.contracts.find((c) => c.symbol === p.symbol) as Contract;
      assert.equal(
        curveReadoutOf(m, p).text,
        `${contract.symbol} · ${formatPercent(contract.annualizedYieldPercent)} · ${contract.daysToMaturity} days`,
      );
    }
  }
});

test('curveReadoutOf says "1 day" for a one-day contract', () => {
  const readout = curveReadoutOf(marketOf('EURTRY'), point(1, 40.5, 'EURTRYZ2026'));
  assert.equal(readout.text, 'EURTRYZ2026 · 40.50% · 1 day');
  assert.equal(readout.accessibilityLabel, 'EUR/TRY EURTRYZ2026: annual yield 40.50%, 1 day to maturity');
});

test('the curve\'s labels, read-out and VoiceOver label use the separators set for the device', () => {
  const market = marketOf('USDTRY');
  withSeparators(TR, () => {
    const points = curvePointsOf(market);
    const [first] = points as [CurvePoint];
    const readout = curveReadoutOf(market, first);
    assert.equal(readout.text, 'USDTRYZ2026 · 35,44% · 30 days');
    assert.equal(readout.accessibilityLabel, 'USD/TRY USDTRYZ2026: annual yield 35,44%, 30 days to maturity');
    const layout = curveLayout(points, BOX);
    for (const label of layout.yLabels) {
      assert.match(label.text, /^\d+,\d\d%$/);
      assert.equal(label.text, formatPercent(label.value, 2, TR));
    }
    const sentence = curveAccessibilityLabel(market, points);
    assert.ok(sentence.startsWith('USD/TRY implied annual yield curve, 16 contracts, from 35,44% at 30 days'), sentence);
    assert.doesNotMatch(sentence, /\d\.\d/);
  });
  assert.equal(curveReadoutOf(market, curvePointsOf(market)[0] as CurvePoint).text, 'USDTRYZ2026 · 35.44% · 30 days');
});

test('the widest y label is the longer of the lowest and highest yield as formatted', () => {
  assert.equal(widestCurveLabel([]), 0);
  assert.equal(widestCurveLabel([point(30, 35.44), point(90, 41.2)]), '35.44%'.length);
  assert.equal(widestCurveLabel([point(30, 9.5), point(90, 123.45)]), '123.45%'.length);
});
