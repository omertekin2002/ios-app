import assert from 'node:assert/strict';
import { test } from 'node:test';

import { keyAfterAction, nearestPointAt, steppedKey, TAP_SLOP, touchKindAfterMove } from './chart-touch.ts';
import { nearestPointAt as curveNearestPointAt } from './curve.ts';
import { priceChartLayout } from './price-chart.ts';

/** Points at the given x positions, in that order, each named by its position in the list. */
function at(...xs: number[]): { points: Array<{ key: string; x: number }> } {
  return { points: xs.map((x, i) => ({ key: `P${i}`, x })) };
}

// --- nearest point ---

test('nearestPointAt picks a point at its own x and the closer of two points between them', () => {
  const chart = at(60, 120, 200, 344);
  assert.equal(nearestPointAt(chart, 60)?.key, 'P0');
  assert.equal(nearestPointAt(chart, 344)?.key, 'P3');
  assert.equal(nearestPointAt(chart, 89)?.key, 'P0');
  assert.equal(nearestPointAt(chart, 91)?.key, 'P1');
  assert.equal(nearestPointAt(chart, 161.5)?.key, 'P2');
});

test('nearestPointAt resolves ties and shared x positions to the earlier point', () => {
  assert.equal(nearestPointAt(at(60, 120, 200), 90)?.key, 'P0');
  assert.equal(nearestPointAt(at(60, 120, 200), 160)?.key, 'P1');
  for (const x of [140, 150, 160]) assert.equal(nearestPointAt(at(60, 150, 150, 300), x)?.key, 'P1');
});

test('nearestPointAt gives the first or last point at or beyond the edges, and null with no points', () => {
  const chart = at(60, 120, 344);
  for (const x of [60, 0, -40]) assert.equal(nearestPointAt(chart, x)?.key, 'P0');
  for (const x of [344, 360, 10_000]) assert.equal(nearestPointAt(chart, x)?.key, 'P2');
  for (const x of [-10, 180, 999]) assert.equal(nearestPointAt(at(180), x)?.key, 'P0');
  assert.equal(nearestPointAt({ points: [] }, 100), null);
});

test('the curve uses the same nearest-point search', () => {
  assert.equal(curveNearestPointAt, nearestPointAt);
});

test('nearestPointAt on a price chart never picks a day with a missing price', () => {
  // Days 1–7, with days 3, 4 and 7 missing: the slots stay, but only published days are points.
  const series = [1, 2, null, null, 5, 6, null].map((price, i) => ({ date: `2026-12-0${i + 1}`, price }));
  const layout = priceChartLayout(series, { width: 410, height: 160, padding: { top: 10, right: 10, bottom: 24, left: 0 } });
  // Trading days are 80 apart across a 400-wide plot (day 7 is left out of the range), so the
  // published days sit at x = 0, 80, 320 and 400.
  assert.deepEqual(
    layout.points.map((point) => [point.date, point.x]),
    [
      ['2026-12-01', 0],
      ['2026-12-02', 80],
      ['2026-12-05', 320],
      ['2026-12-06', 400],
    ],
  );
  const dateAt = (x: number) => nearestPointAt(layout, x)?.date;
  // Over the missing days 3 (x 160) and 4 (x 240): the nearest published neighbour, the earlier
  // one on a tie halfway between them.
  assert.equal(dateAt(160), '2026-12-02');
  assert.equal(dateAt(200), '2026-12-02');
  assert.equal(dateAt(201), '2026-12-05');
  assert.equal(dateAt(240), '2026-12-05');
  // At or past the edges, and past the missing day 7: the first or last published day.
  assert.equal(dateAt(-20), '2026-12-01');
  assert.equal(dateAt(400), '2026-12-06');
  assert.equal(dateAt(500), '2026-12-06');
  for (let x = -50; x <= 500; x += 5) assert.ok(layout.points.some((point) => point.date === dateAt(x)));
});

// --- tap, scrub or scroll ---

test('a touch stays a tap while it moves no further than the slop either way', () => {
  for (const [dx, dy] of [
    [0, 0],
    [TAP_SLOP, 0],
    [-TAP_SLOP, TAP_SLOP],
    [3, -5],
  ]) {
    assert.equal(touchKindAfterMove(dx as number, dy as number), 'tap', `${dx}, ${dy}`);
  }
});

test('past the slop, a mostly horizontal move scrubs and a mostly vertical one scrolls', () => {
  assert.equal(touchKindAfterMove(TAP_SLOP + 1, 0), 'scrub');
  assert.equal(touchKindAfterMove(-20, 12), 'scrub');
  assert.equal(touchKindAfterMove(0, TAP_SLOP + 1), 'scroll');
  assert.equal(touchKindAfterMove(15, -40), 'scroll');
  // As wide as it is tall: a scrub, as on the board before the logic was shared.
  assert.equal(touchKindAfterMove(10, 10), 'scrub');
  assert.equal(touchKindAfterMove(-10, -10), 'scrub');
});

test('the slop can be set per chart', () => {
  assert.equal(touchKindAfterMove(10, 0, 12), 'tap');
  assert.equal(touchKindAfterMove(13, 0, 12), 'scrub');
});

// --- stepping (VoiceOver's swipe up or down) ---

test('steppedKey moves one point forward or back from the selected one', () => {
  const keys = ['A', 'B', 'C', 'D'];
  assert.equal(steppedKey(keys, 'A', 'next'), 'B');
  assert.equal(steppedKey(keys, 'B', 'next'), 'C');
  assert.equal(steppedKey(keys, 'C', 'previous'), 'B');
  assert.equal(steppedKey(keys, 'D', 'previous'), 'C');
});

test('steppedKey starts from the first point going forward and the last going back', () => {
  const keys = ['A', 'B', 'C'];
  assert.equal(steppedKey(keys, null, 'next'), 'A');
  assert.equal(steppedKey(keys, null, 'previous'), 'C');
});

test('steppedKey stays on the end point at either end of the chart', () => {
  const keys = ['A', 'B', 'C'];
  assert.equal(steppedKey(keys, 'C', 'next'), 'C');
  assert.equal(steppedKey(keys, 'A', 'previous'), 'A');
  // Stepping on from an end keeps returning it.
  let key: string | null = null;
  for (let i = 0; i < 10; i += 1) key = steppedKey(keys, key, 'next');
  assert.equal(key, 'C');
  for (let i = 0; i < 10; i += 1) key = steppedKey(keys, key, 'previous');
  assert.equal(key, 'A');
});

test('steppedKey treats a selection no longer among the points as no selection', () => {
  const keys = ['A', 'B', 'C'];
  assert.equal(steppedKey(keys, 'gone', 'next'), 'A');
  assert.equal(steppedKey(keys, 'gone', 'previous'), 'C');
});

test('steppedKey on one point always gives it, and with no points gives null', () => {
  for (const selected of [null, 'A', 'gone']) {
    assert.equal(steppedKey(['A'], selected, 'next'), 'A');
    assert.equal(steppedKey(['A'], selected, 'previous'), 'A');
    assert.equal(steppedKey([], selected, 'next'), null);
    assert.equal(steppedKey([], selected, 'previous'), null);
  }
});

test('steppedKey on a price chart steps over days with a missing price', () => {
  // Days 1–7, with days 3, 4 and 7 missing: only the published days are drawn points.
  const series = [1, 2, null, null, 5, 6, null].map((price, i) => ({ date: `2026-12-0${i + 1}`, price }));
  const layout = priceChartLayout(series, { width: 410, height: 160, padding: { top: 10, right: 10, bottom: 24, left: 0 } });
  const keys = layout.points.map((point) => point.date);
  const walk = (start: string | null, direction: 'next' | 'previous') => {
    const seen: string[] = [];
    let key = start;
    for (let i = 0; i < keys.length + 2; i += 1) {
      key = steppedKey(keys, key, direction);
      if (key !== null) seen.push(key);
    }
    return seen;
  };
  assert.deepEqual(walk(null, 'next'), [
    '2026-12-01',
    '2026-12-02',
    '2026-12-05',
    '2026-12-06',
    '2026-12-06',
    '2026-12-06',
  ]);
  assert.deepEqual(walk(null, 'previous'), [
    '2026-12-06',
    '2026-12-05',
    '2026-12-02',
    '2026-12-01',
    '2026-12-01',
    '2026-12-01',
  ]);
  assert.equal(steppedKey(keys, '2026-12-02', 'next'), '2026-12-05');
  assert.equal(steppedKey(keys, '2026-12-05', 'previous'), '2026-12-02');
});

test('keyAfterAction steps forward on increment and back on decrement', () => {
  const keys = ['A', 'B', 'C'];
  assert.equal(keyAfterAction('increment', keys, null), 'A');
  assert.equal(keyAfterAction('increment', keys, 'A'), 'B');
  assert.equal(keyAfterAction('decrement', keys, null), 'C');
  assert.equal(keyAfterAction('decrement', keys, 'B'), 'A');
  // Clamped at the ends: the selection stays the same key.
  assert.equal(keyAfterAction('increment', keys, 'C'), 'C');
  assert.equal(keyAfterAction('decrement', keys, 'A'), 'A');
});

test('keyAfterAction leaves the selection alone for any other action, and with no points', () => {
  for (const action of ['activate', 'magicTap', 'escape', 'longpress', '']) {
    assert.equal(keyAfterAction(action, ['A', 'B'], 'B'), 'B', action);
    assert.equal(keyAfterAction(action, ['A', 'B'], null), null, action);
  }
  assert.equal(keyAfterAction('increment', [], null), null);
  assert.equal(keyAfterAction('decrement', [], 'gone'), 'gone');
});

test('keyAfterAction applied in a row steps once per action, as queued swipes do', () => {
  const keys = ['A', 'B', 'C', 'D'];
  let key: string | null = null;
  for (let i = 0; i < 3; i += 1) key = keyAfterAction('increment', keys, key);
  assert.equal(key, 'C');
});
