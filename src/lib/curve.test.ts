import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { parseMarketSnapshot, type Contract, type Market, type MarketSnapshot } from '../data/market/schema.ts';
import { formatPercent } from './format.ts';
import {
  curveAccessibilityLabel,
  curveLayout,
  curvePointsOf,
  MIN_LABEL_GAP,
  niceStep,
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
