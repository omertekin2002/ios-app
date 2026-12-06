import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { NetworkError } from '../data/http.ts';
import { parseMarketHistory, type MarketHistory } from '../data/market/history.ts';
import {
  contractHistorySeries,
  hasEnoughCloses,
  HISTORY_READOUT_HINT,
  HISTORY_SAVED_COPY,
  HISTORY_STEP_HINT,
  historiesReducer,
  historyReadoutOf,
  historyViewOf,
  selectableCloses,
  widestYieldLabel,
  yieldHistoryAccessibilityLabel,
  yieldHistoryCaption,
  yieldHistoryLayout,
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
  const layout = yieldHistoryLayout(series, BOX);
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
  const layout = yieldHistoryLayout(series, BOX);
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
      yieldHistoryLayout(series, BOX).yLabels.map((label) => label.text),
      ['35,44%', '32,16%'],
    );
    assert.match(yieldHistoryAccessibilityLabel(series), /lowest 32,16%, highest 35,44%$/);
  } finally {
    setNumberSeparators(DEFAULT_SEPARATORS);
  }
});

test('the widest y label is the longest formatted yield', () => {
  assert.equal(widestYieldLabel(contractHistorySeries(history(), 'USDTRYZ2026')), '35.44%'.length);
  assert.equal(widestYieldLabel({ points: [], leftOut: 0 }), 0);
});

// --- spoken summary ---

test('the spoken summary names the closes, the dates and the published lowest and highest yield', () => {
  assert.equal(
    yieldHistoryAccessibilityLabel(contractHistorySeries(history(), 'USDTRYZ2026')),
    'Annual yield at 6 closes from 12 Nov to 1 Dec 2026, lowest 32.16%, highest 35.44%',
  );
  assert.equal(
    yieldHistoryAccessibilityLabel(contractHistorySeries(history(), 'USDTRYK2027')),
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
    yieldHistoryAccessibilityLabel(across),
    'Annual yield at 2 closes from 31 Dec 2026 to 4 Jan 2027, lowest 30.00%, highest 31.50%',
  );
  const flat: ContractHistorySeries = {
    points: [
      { date: '2026-12-01', value: 30 },
      { date: '2026-12-02', value: 30 },
    ],
    leftOut: 0,
  };
  assert.equal(yieldHistoryAccessibilityLabel(flat), 'Annual yield at 2 closes from 1 Dec to 2 Dec 2026, every one 30.00%');
  assert.equal(
    yieldHistoryAccessibilityLabel(contractHistorySeries(history(), 'USDTRYH2028')),
    'Annual yield at 1 close, 1 Dec 2026: 31.76%',
  );
  assert.equal(yieldHistoryAccessibilityLabel({ points: [], leftOut: 0 }), 'Annual yield: no archived closes.');
});

// --- read-out (touch and VoiceOver) ---

test('the read-out is the close\'s session date and its published annual yield, written as the board writes yields', () => {
  const readout = historyReadoutOf({ date: '2026-12-04', price: 35.43543236628539 });
  assert.equal(readout.text, '4 Dec 2026 · 35.44%');
  assert.equal(readout.accessibilityLabel, 'Annual yield on 4 Dec 2026: 35.44%');
  assert.equal(historyReadoutOf({ date: '2026-01-02', price: -1.5 }).text, '2 Jan 2026 · -1.50%');
  assert.equal(HISTORY_READOUT_HINT, 'Tap the chart to read a close');
  assert.equal(HISTORY_STEP_HINT, 'Swipe up or down to read each close');
});

test('the read-out uses the device’s separators', () => {
  setNumberSeparators(TR);
  try {
    const readout = historyReadoutOf({ date: '2026-12-01', price: 35.43543236628539 });
    assert.equal(readout.text, '1 Dec 2026 · 35,44%');
    assert.equal(readout.accessibilityLabel, 'Annual yield on 1 Dec 2026: 35,44%');
  } finally {
    setNumberSeparators(DEFAULT_SEPARATORS);
  }
});

test('every drawn close reads its own archived yield, never a recalculated one', () => {
  const series = contractHistorySeries(history(), 'USDTRYZ2026');
  const layout = yieldHistoryLayout(series, BOX);
  assert.deepEqual(
    layout.points.map((point) => historyReadoutOf(point).text),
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
  const layout = yieldHistoryLayout(series, BOX);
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
  assert.deepEqual(yieldHistoryCaption(h, contractHistorySeries(h, 'USDTRYZ2026'), false), [
    "End-of-day closes from futuresyield's history archive, latest 1 Dec 2026.",
    "2 closes captured after midnight aren't shown.",
  ]);
  assert.deepEqual(yieldHistoryCaption(h, contractHistorySeries(h, 'USDTRYH2028'), true), [
    "End-of-day closes from futuresyield's history archive, latest 1 Dec 2026.",
    HISTORY_SAVED_COPY,
  ]);
  assert.deepEqual(yieldHistoryCaption(h, { points: [], leftOut: 1 }, false)[1], "1 close captured after midnight isn't shown.");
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
