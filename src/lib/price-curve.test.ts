import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { parseMarketSnapshot, type Contract, type Market, type MarketSnapshot } from '../data/market/schema.ts';
import { curveLayout, curvePointsOf, nearestPointAt } from './curve.ts';
import { formatPrice } from './format.ts';
import {
  priceCurveAccessibilityLabel,
  priceCurveLayout,
  priceCurvePointsOf,
  priceCurveReadoutOf,
  widestPriceCurveLabel,
  type PriceCurvePoint,
} from './price-curve.ts';
import { MIN_LABEL_GAP } from './scale.ts';
import { DEFAULT_SEPARATORS, setNumberSeparators } from './separators.ts';

function fixture(): MarketSnapshot {
  const url = new URL('../data/market/fixtures/market.v4.json', import.meta.url);
  return parseMarketSnapshot(JSON.parse(readFileSync(url, 'utf8')));
}

function marketOf(key: string): Market {
  return fixture().markets[key] as Market;
}

/** `market` with its contracts replaced and, optionally, another spot. */
function withContracts(market: Market, contracts: Contract[], spot = market.spot.last): Market {
  return { ...market, spot: { ...market.spot, last: spot }, contracts };
}

const BOX = { width: 360, height: 160, padding: { top: 10, right: 10, bottom: 24, left: 60 } };

function point(days: number, price: number, symbol = `C${days}`): PriceCurvePoint {
  return { symbol, days, price };
}

// --- point selection ---

test('every fixture market gives one point per available contract with a price, in maturity order', () => {
  for (const [key, count] of [
    ['USDTRY', 16],
    ['EURTRY', 4],
    ['XAUTRY', 3],
  ] as const) {
    const market = marketOf(key);
    const points = priceCurvePointsOf(market);
    assert.equal(points.length, count, key);
    const days = points.map((p) => p.days);
    assert.deepEqual(days, [...days].sort((a, b) => a - b), `${key} sorted`);
    // Values are taken exactly as published.
    for (const p of points) {
      const contract = market.contracts.find((c) => c.symbol === p.symbol) as Contract;
      assert.equal(p.days, contract.daysToMaturity);
      assert.equal(p.price, contract.last);
    }
  }
});

test('leaves out contracts without a price or not available, never drawing them as zero', () => {
  const market = marketOf('USDTRY');
  const [first, second, third, ...rest] = market.contracts as [Contract, Contract, Contract];
  const edited = withContracts(market, [
    { ...first, last: null },
    { ...second, status: 'unavailable' },
    { ...third, annualizedYieldPercent: null },
    ...rest,
  ]);
  const points = priceCurvePointsOf(edited);
  const symbols = points.map((p) => p.symbol);
  assert.equal(points.length, market.contracts.length - 2);
  assert.ok(!symbols.includes(first.symbol));
  assert.ok(!symbols.includes(second.symbol));
  // A missing yield doesn't take a contract off the price curve.
  assert.ok(symbols.includes(third.symbol));
  assert.ok(points.every((p) => p.price !== 0));
  // The yield curve is unaffected by a missing price only through its own rules.
  assert.ok(curvePointsOf(edited).some((p) => p.symbol === first.symbol));
});

test('a contract without days to maturity is left out', () => {
  const market = marketOf('EURTRY');
  const [first, ...rest] = market.contracts as [Contract, ...Contract[]];
  const edited = withContracts(market, [{ ...first, daysToMaturity: null as unknown as number }, ...rest]);
  assert.deepEqual(
    priceCurvePointsOf(edited).map((p) => p.symbol),
    rest.map((c) => c.symbol),
  );
});

test('sorts by days even when the file lists contracts out of order', () => {
  const market = marketOf('XAUTRY');
  const edited = withContracts(market, [...market.contracts].reverse());
  assert.deepEqual(
    priceCurvePointsOf(edited).map((p) => p.symbol),
    priceCurvePointsOf(market).map((p) => p.symbol),
  );
});

test('an empty market has no points', () => {
  assert.deepEqual(priceCurvePointsOf(withContracts(marketOf('USDTRY'), [])), []);
});

// --- layout ---

test('fixture price curves fit the box, with the spot inside the y range', () => {
  for (const key of ['USDTRY', 'EURTRY', 'XAUTRY']) {
    const market = marketOf(key);
    const points = priceCurvePointsOf(market);
    const layout = priceCurveLayout(market, points, BOX);
    assert.equal(layout.points.length, points.length, key);
    const { plot } = layout;
    for (const p of layout.points) {
      assert.ok(p.x >= plot.left && p.x <= plot.left + plot.width, `${key} x`);
      assert.ok(p.y >= plot.top && p.y <= plot.top + plot.height, `${key} y`);
    }
    const domain = layout.yDomain!;
    assert.ok(domain.min <= market.spot.last && market.spot.last <= domain.max, `${key} spot in domain`);
    const spot = layout.spot!;
    assert.equal(spot.value, market.spot.last);
    assert.ok(spot.y >= plot.top && spot.y <= plot.top + plot.height, `${key} spot line in plot`);
    assert.equal(spot.text, `Spot ${formatPrice(market.spot.last, market.priceDigits)}`);
    // The first contract is at the left edge, the last at the right.
    assert.equal(layout.points[0]!.x, plot.left);
    assert.equal(layout.points[layout.points.length - 1]!.x, plot.left + plot.width);
    // Higher prices are further up.
    const sortedByPrice = [...layout.points].sort((a, b) => a.price - b.price);
    for (let i = 1; i < sortedByPrice.length; i += 1) {
      assert.ok(sortedByPrice[i]!.y <= sortedByPrice[i - 1]!.y, `${key} y order`);
    }
  }
});

test('USD/TRY: labels are the published lowest and highest price in price_digits, and the spot label', () => {
  const market = marketOf('USDTRY');
  const layout = priceCurveLayout(market, priceCurvePointsOf(market), BOX);
  assert.deepEqual(
    layout.yLabels.map((label) => label.text),
    ['73.4000', '52.1200'],
  );
  assert.deepEqual(
    layout.xLabels.map((label) => label.text),
    ['30 days', '486 days'],
  );
  assert.equal(layout.spot!.text, 'Spot 50.8367');
  // In contango the spot is the lowest value, so its line is below every point.
  assert.ok(layout.points.every((p) => p.y < layout.spot!.y));
  assert.equal(layout.spot!.labelAbove, true);
});

test('XAU/TRY: labels use its two price digits with grouping', () => {
  const market = marketOf('XAUTRY');
  const layout = priceCurveLayout(market, priceCurvePointsOf(market), BOX);
  assert.deepEqual(
    layout.yLabels.map((label) => label.text),
    ['6,875.00', '6,109.90'],
  );
  assert.equal(layout.spot!.text, 'Spot 5,890.61');
  assert.equal(widestPriceCurveLabel(market, priceCurvePointsOf(market)), '6,875.00'.length);
});

test('a spot above every price stays inside the range, with its label below the line near the top', () => {
  const market = marketOf('EURTRY');
  const points = priceCurvePointsOf(market);
  const high = 90;
  const layout = priceCurveLayout(withContracts(market, market.contracts, high), points, BOX);
  assert.ok(layout.yDomain!.max >= high);
  const spot = layout.spot!;
  assert.ok(spot.y >= layout.plot.top);
  assert.ok(layout.points.every((p) => p.y > spot.y));
  assert.equal(spot.labelAbove, spot.y - layout.plot.top >= MIN_LABEL_GAP);
  // The y labels stay the contracts' own lowest and highest, not the spot.
  assert.deepEqual(
    layout.yLabels.map((label) => label.value),
    [76.048, 56.805],
  );
});

test('a larger label needs more room above the spot line before it sits there', () => {
  const market = marketOf('USDTRY');
  const points = priceCurvePointsOf(market);
  const spot = priceCurveLayout(market, points, BOX).spot!;
  const room = spot.y - priceCurveLayout(market, points, BOX).plot.top;
  assert.equal(spot.labelAbove, true);
  assert.equal(priceCurveLayout(market, points, { ...BOX, labelGap: room }).spot!.labelAbove, true);
  assert.equal(priceCurveLayout(market, points, { ...BOX, labelGap: room + 1 }).spot!.labelAbove, false);
});

test('the spot does not change where points go when it already lies inside their range', () => {
  const points = [point(30, 100), point(60, 102), point(90, 104)];
  const market = withContracts(marketOf('USDTRY'), [], 101);
  const withSpot = priceCurveLayout(market, points, BOX);
  const withoutSpot = priceCurveLayout(withContracts(market, [], Number.NaN), points, BOX);
  assert.deepEqual(withSpot.points, withoutSpot.points);
  assert.equal(withoutSpot.spot, null);
});

test('a flat curve is drawn in the middle of a 1% range, not stretched over the whole height', () => {
  const points = [point(30, 100), point(60, 100.01), point(90, 100.02)];
  const layout = priceCurveLayout(withContracts(marketOf('USDTRY'), [], 100.01), points, BOX);
  const ys = layout.points.map((p) => p.y);
  assert.ok(Math.max(...ys) - Math.min(...ys) < BOX.height / 4);
});

test('zero points: no path, labels or spot; one point sits in the middle', () => {
  const market = marketOf('USDTRY');
  const empty = priceCurveLayout(market, [], BOX);
  assert.equal(empty.path, '');
  assert.equal(empty.yDomain, null);
  assert.deepEqual(empty.yLabels, []);
  assert.equal(empty.spot, null);

  const one = priceCurveLayout(market, [point(30, 52.12, 'USDTRYZ2026')], BOX);
  assert.equal(one.points.length, 1);
  assert.equal(one.points[0]!.x, BOX.padding.left + (BOX.width - BOX.padding.left - BOX.padding.right) / 2);
  assert.equal(one.yLabels.length, 1);
  assert.equal(one.xLabels.length, 1);
  assert.ok(one.spot !== null);
});

test('the path runs through every point in maturity order', () => {
  const market = marketOf('USDTRY');
  const layout = priceCurveLayout(market, priceCurvePointsOf(market), BOX);
  const pairs = [...layout.path.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
  assert.deepEqual(
    pairs,
    layout.points.map((p) => [p.x, p.y]),
  );
});

test('the yield curve layout is unchanged by the shared layout code', () => {
  const market = marketOf('USDTRY');
  const layout = curveLayout(curvePointsOf(market), BOX);
  assert.ok(!('spot' in layout));
  assert.ok(!('yOf' in layout));
  assert.deepEqual(
    layout.yTicks.map((tick) => tick.value),
    [30, 32, 34, 36, 38],
  );
});

test('nearestPointAt picks contracts on the price curve, never a left-out one', () => {
  const market = marketOf('USDTRY');
  const [first, ...rest] = market.contracts as [Contract, ...Contract[]];
  const edited = withContracts(market, [{ ...first, last: null }, ...rest]);
  const layout = priceCurveLayout(edited, priceCurvePointsOf(edited), BOX);
  assert.equal(nearestPointAt(layout, 0)!.symbol, rest[0]!.symbol);
  for (const p of layout.points) assert.equal(nearestPointAt(layout, p.x)!.symbol, p.symbol);
});

// --- text ---

test('reads each fixture price curve as one sentence with the published values and the spot', () => {
  assert.equal(
    priceCurveAccessibilityLabel(marketOf('USDTRY'), priceCurvePointsOf(marketOf('USDTRY'))),
    'USD/TRY futures price curve, 16 contracts, from 52.1200 at 30 days to 73.4000 at 486 days, ' +
      'lowest 52.1200, highest 73.4000, spot 50.8367.',
  );
  assert.equal(
    priceCurveAccessibilityLabel(marketOf('XAUTRY'), priceCurvePointsOf(marketOf('XAUTRY'))),
    'XAU/TRY futures price curve, 3 contracts, from 6,109.90 at 30 days to 6,875.00 at 150 days, ' +
      'lowest 6,109.90, highest 6,875.00, spot 5,890.61.',
  );
});

test('reads an empty or one-point price curve', () => {
  const market = marketOf('USDTRY');
  assert.equal(
    priceCurveAccessibilityLabel(market, []),
    'USD/TRY futures price curve: no contracts with a published price, spot 50.8367.',
  );
  assert.equal(
    priceCurveAccessibilityLabel(market, [point(30, 52.12)]),
    'USD/TRY futures price curve, 1 contract, 52.1200 at 30 days, spot 50.8367.',
  );
});

test('priceCurveReadoutOf shows the symbol, last price and days to maturity as the rows format them', () => {
  const market = marketOf('USDTRY');
  const first = priceCurvePointsOf(market)[0]!;
  assert.deepEqual(priceCurveReadoutOf(market, first), {
    text: 'USDTRYZ2026 · 52.1200 · 30 days',
    accessibilityLabel: 'USD/TRY USDTRYZ2026: last price 52.1200, 30 days to maturity',
  });
  assert.equal(priceCurveReadoutOf(market, point(1, 52.12, 'X')).text, 'X · 52.1200 · 1 day');
});

test("the price curve's labels, read-out and VoiceOver label use the separators set for the device", () => {
  setNumberSeparators({ decimal: ',', grouping: '.' });
  try {
    const market = marketOf('XAUTRY');
    const points = priceCurvePointsOf(market);
    const layout = priceCurveLayout(market, points, BOX);
    assert.deepEqual(
      layout.yLabels.map((label) => label.text),
      ['6.875,00', '6.109,90'],
    );
    assert.equal(layout.spot!.text, 'Spot 5.890,61');
    assert.equal(priceCurveReadoutOf(market, points[0]!).text, 'XAUTRYZ2026 · 6.109,90 · 30 days');
    assert.match(priceCurveAccessibilityLabel(market, points), /spot 5\.890,61\.$/);
  } finally {
    setNumberSeparators(DEFAULT_SEPARATORS);
  }
});
