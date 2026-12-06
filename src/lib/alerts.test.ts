import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import type { AlertState, ContractAlert } from '../data/market/alerts.ts';
import { parseMarketSnapshot, type Contract, type MarketSnapshot } from '../data/market/schema.ts';
import {
  alertStatusLines,
  conditionText,
  evaluateAlert,
  evaluateAlerts,
  formatAlertTime,
  formatAlertValue,
  formatThreshold,
  isPast,
  NOT_CHECKED_YET,
  parseThreshold,
  thresholdInputText,
  triggeredAlertRowsOf,
} from './alerts.ts';
import { DEFAULT_SEPARATORS, setNumberSeparators } from './separators.ts';

const FIXTURE = parseMarketSnapshot(
  JSON.parse(readFileSync(new URL('../data/market/fixtures/market.v4.json', import.meta.url), 'utf8')),
);

const TR = { decimal: ',', grouping: '.' };

/** The fixture with `generatedAt` and the given contracts' fields changed. */
function snapshotWith(
  generatedAt: string,
  changes: Record<string, Partial<Contract>> = {},
  base: MarketSnapshot = FIXTURE,
): MarketSnapshot {
  const markets = Object.fromEntries(
    Object.entries(base.markets).map(([key, market]) => [
      key,
      { ...market, contracts: market.contracts.map((c) => ({ ...c, ...(changes[c.symbol] ?? {}) })) },
    ]),
  );
  return { ...base, generatedAt, markets };
}

function alert(symbol: string, overrides: Partial<ContractAlert> = {}): ContractAlert {
  const market = symbol.slice(0, 6);
  return { kind: 'contract-yield', market, symbol, direction: 'above', threshold: 35, state: null, ...overrides };
}

const T1 = '2026-12-02T11:20:00+03:00';
const T2 = '2026-12-02T14:20:00+03:00';
const T3 = '2026-12-02T15:20:00+03:00';

// ---------------------------------------------------------------------------------------------
// parseThreshold
// ---------------------------------------------------------------------------------------------

test('a threshold is read with the device\'s decimal separator', () => {
  assert.deepEqual(parseThreshold('35.5', DEFAULT_SEPARATORS), { ok: true, value: 35.5 });
  assert.deepEqual(parseThreshold('35,5', TR), { ok: true, value: 35.5 });
  assert.deepEqual(parseThreshold(' 35 ', DEFAULT_SEPARATORS), { ok: true, value: 35 });
  assert.deepEqual(parseThreshold('35.5%', DEFAULT_SEPARATORS), { ok: true, value: 35.5 });
  assert.deepEqual(parseThreshold('35,5 %', TR), { ok: true, value: 35.5 });
  assert.deepEqual(parseThreshold('.5', DEFAULT_SEPARATORS), { ok: true, value: 0.5 });
  assert.deepEqual(parseThreshold('-1.25', DEFAULT_SEPARATORS), { ok: true, value: -1.25 });
  assert.deepEqual(parseThreshold('−1,25', TR), { ok: true, value: -1.25 });
  assert.deepEqual(parseThreshold('-0', DEFAULT_SEPARATORS), { ok: true, value: 0 });
  assert.deepEqual(parseThreshold('35.435412', DEFAULT_SEPARATORS), { ok: true, value: 35.435412 });
});

test('grouping in the right places is accepted', () => {
  assert.deepEqual(parseThreshold('1,000.5', DEFAULT_SEPARATORS), { ok: true, value: 1000.5 });
  assert.deepEqual(parseThreshold('1.000,5', TR), { ok: true, value: 1000.5 });
  assert.deepEqual(parseThreshold('1.000', TR), { ok: true, value: 1000 });
  assert.deepEqual(parseThreshold('1 000,5', { decimal: ',', grouping: ' ' }), { ok: true, value: 1000.5 });
});

test('empty, non-numeric or ambiguous input is rejected with the reason', () => {
  assert.deepEqual(parseThreshold('', DEFAULT_SEPARATORS), {
    ok: false,
    reason: 'Enter an annual yield in percent, e.g. 35.5.',
  });
  assert.deepEqual(parseThreshold('  %', TR), { ok: false, reason: 'Enter an annual yield in percent, e.g. 35,5.' });
  assert.deepEqual(parseThreshold('abc', DEFAULT_SEPARATORS), { ok: false, reason: 'Enter a number, e.g. 35.5.' });
  assert.deepEqual(parseThreshold('35a', TR), { ok: false, reason: 'Enter a number, e.g. 35,5.' });
  assert.deepEqual(parseThreshold('-', DEFAULT_SEPARATORS), { ok: false, reason: 'Enter a number, e.g. 35.5.' });
  // A grouping separator where a decimal one belongs, or two decimal separators.
  assert.deepEqual(parseThreshold('35.5', TR), { ok: false, reason: 'Write decimals with “,”, e.g. 35,5.' });
  assert.deepEqual(parseThreshold('35,5', DEFAULT_SEPARATORS), { ok: false, reason: 'Write decimals with “.”, e.g. 35.5.' });
  assert.deepEqual(parseThreshold('1,00.5', DEFAULT_SEPARATORS), { ok: false, reason: 'Write decimals with “.”, e.g. 35.5.' });
  assert.deepEqual(parseThreshold('35.5.1', DEFAULT_SEPARATORS), { ok: false, reason: 'Write decimals with “.”, e.g. 35.5.' });
  assert.deepEqual(parseThreshold('35.1234567', DEFAULT_SEPARATORS), { ok: false, reason: 'Use at most 6 decimal places.' });
});

// ---------------------------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------------------------

test('a threshold is written as the board writes yields, with more digits only when typed so', () => {
  assert.equal(formatThreshold(35, DEFAULT_SEPARATORS), '35.00%');
  assert.equal(formatThreshold(35.5, TR), '35,50%');
  assert.equal(formatThreshold(35.4354, DEFAULT_SEPARATORS), '35.4354%');
  assert.equal(formatThreshold(1000.5, TR), '1.000,50%');
  assert.equal(thresholdInputText(35.5, TR), '35,5');
  assert.equal(thresholdInputText(35, DEFAULT_SEPARATORS), '35');
  assert.equal(thresholdInputText(1000.25, DEFAULT_SEPARATORS), '1000.25');
});

test('a published value near its threshold shows enough digits to explain the result', () => {
  assert.equal(formatAlertValue(35.43543236628539, 35, DEFAULT_SEPARATORS), '35.44%');
  assert.equal(formatAlertValue(35.43543236628539, 35.44, DEFAULT_SEPARATORS), '35.435%');
  assert.equal(formatAlertValue(35.4401, 35.44, DEFAULT_SEPARATORS), '35.4401%');
  assert.equal(formatAlertValue(35.44, 35.44, DEFAULT_SEPARATORS), '35.44%');
  // Never rounded across a threshold typed with more digits.
  assert.equal(formatAlertValue(35.4353, 35.4354, DEFAULT_SEPARATORS), '35.4353%');
  assert.equal(formatAlertValue(35.43535, 35.4354, TR), '35,43535%');
});

test('times are written in their published offset, with the date when it is not the reference\'s', () => {
  assert.equal(formatAlertTime(T2, '2026-12-02T14:21:00+03:00'), '14:20');
  assert.equal(formatAlertTime('2026-12-01T18:09:00+03:00', '2026-12-02T07:42:47+03:00'), '1 Dec 2026 18:09');
  assert.equal(formatAlertTime('soon', T2), 'soon');
});

// ---------------------------------------------------------------------------------------------
// Evaluation
// ---------------------------------------------------------------------------------------------

test('past means strictly past: exactly at the threshold is not', () => {
  assert.equal(isPast('above', 35, 35.01), true);
  assert.equal(isPast('above', 35, 35), false);
  assert.equal(isPast('above', 35, 34.99), false);
  assert.equal(isPast('below', 35, 34.99), true);
  assert.equal(isPast('below', 35, 35), false);
  assert.equal(isPast('below', 35, 35.01), false);
});

test('a first check records the side, the time and the value seen', () => {
  const snapshot = snapshotWith(T2, { USDTRYZ2026: { annualizedYieldPercent: 35.44, updatedAt: T1 } });
  const checked = evaluateAlert(alert('USDTRYZ2026'), snapshot);
  assert.deepEqual(checked.state, { side: 'past', sinceAt: T1, lastCheckedAt: T1, lastValue: 35.44, snapshotAt: T2 });
  // A contract without its own time uses the snapshot's.
  const noTime = evaluateAlert(alert('USDTRYZ2026'), snapshotWith(T2, { USDTRYZ2026: { annualizedYieldPercent: 35, updatedAt: null } }));
  assert.deepEqual(noTime.state, { side: 'notPast', sinceAt: T2, lastCheckedAt: T2, lastValue: 35, snapshotAt: T2 });
});

test('a yield exactly at the threshold is not past, above or below', () => {
  const snapshot = snapshotWith(T2, { USDTRYZ2026: { annualizedYieldPercent: 35 } });
  assert.equal(evaluateAlert(alert('USDTRYZ2026'), snapshot).state?.side, 'notPast');
  assert.equal(evaluateAlert(alert('USDTRYZ2026', { direction: 'below' }), snapshot).state?.side, 'notPast');
});

test('a null yield or a contract the snapshot does not list changes nothing and never counts as past', () => {
  const nullYield = snapshotWith(T2, { USDTRYZ2026: { annualizedYieldPercent: null } });
  const fresh = alert('USDTRYZ2026');
  assert.equal(evaluateAlert(fresh, nullYield), fresh);
  const below = alert('USDTRYZ2026', { direction: 'below', threshold: 1000 });
  assert.equal(evaluateAlert(below, nullYield), below);
  const past = alert('USDTRYZ2026', {
    state: { side: 'notPast', sinceAt: T1, lastCheckedAt: T1, lastValue: 30, snapshotAt: T1 },
  });
  assert.equal(evaluateAlert(past, nullYield), past);
  const unlisted = alert('USDTRYX2025');
  assert.equal(evaluateAlert(unlisted, snapshotWith(T2)), unlisted);
  const otherMarket = alert('GBPTRYZ2026');
  assert.equal(evaluateAlert(otherMarket, snapshotWith(T2)), otherMarket);
  assert.deepEqual(triggeredAlertRowsOf(nullYield, [evaluateAlert(fresh, nullYield)]), []);
  assert.deepEqual(triggeredAlertRowsOf(snapshotWith(T2), [{ ...unlisted, state: { side: 'past', sinceAt: T1, lastCheckedAt: T1, lastValue: 40, snapshotAt: T1 } }]), []);
});

test('a snapshot not newer than the last one checked leaves the state unchanged', () => {
  const first = evaluateAlert(alert('USDTRYZ2026'), snapshotWith(T2, { USDTRYZ2026: { annualizedYieldPercent: 36, updatedAt: T2 } }));
  for (const generatedAt of [T2, T1]) {
    const moved = snapshotWith(generatedAt, { USDTRYZ2026: { annualizedYieldPercent: 30, updatedAt: T3 } });
    assert.equal(evaluateAlert(first, moved), first);
    const list = [first];
    assert.equal(evaluateAlerts(list, moved), list);
  }
});

test('the same side records the latest check; a change records both ends', () => {
  let current = evaluateAlert(alert('USDTRYZ2026'), snapshotWith(T1, { USDTRYZ2026: { annualizedYieldPercent: 35.2, updatedAt: T1 } }));
  current = evaluateAlert(current, snapshotWith(T2, { USDTRYZ2026: { annualizedYieldPercent: 35.44, updatedAt: T2 } }));
  assert.deepEqual(current.state, { side: 'past', sinceAt: T1, lastCheckedAt: T2, lastValue: 35.44, snapshotAt: T2 });
  current = evaluateAlert(current, snapshotWith(T3, { USDTRYZ2026: { annualizedYieldPercent: 34.9, updatedAt: T3 } }));
  assert.deepEqual(current.state, {
    side: 'notPast',
    sinceAt: T3,
    previousSideSince: T1,
    previousSideUntil: T2,
    lastCheckedAt: T3,
    lastValue: 34.9,
    snapshotAt: T3,
  });
});

test('the same value at the same time on the same side changes nothing, so nothing is saved', () => {
  const snapshot = snapshotWith(T1, { USDTRYZ2026: { annualizedYieldPercent: 35.44, updatedAt: T1 } });
  const first = evaluateAlert(alert('USDTRYZ2026'), snapshot);
  const later = snapshotWith(T2, { USDTRYZ2026: { annualizedYieldPercent: 35.44, updatedAt: T1 } });
  assert.equal(evaluateAlert(first, later), first);
});

test('every market\'s alerts are checked against the one snapshot', () => {
  const snapshot = snapshotWith(T2);
  const alerts = [alert('USDTRYZ2026'), alert('EURTRYZ2026', { threshold: 39 }), alert('XAUTRYZ2026', { direction: 'below', threshold: 50 })];
  const checked = evaluateAlerts(alerts, snapshot);
  assert.notEqual(checked, alerts);
  assert.deepEqual(checked.map((a) => a.state?.side), ['past', 'past', 'notPast']);
  assert.equal(evaluateAlerts([], snapshot).length, 0);
});

// ---------------------------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------------------------

test('the status says what was seen and when', () => {
  setNumberSeparators(DEFAULT_SEPARATORS);
  assert.deepEqual(alertStatusLines(alert('USDTRYZ2026'), T2), [NOT_CHECKED_YET]);
  const state: AlertState = { side: 'past', sinceAt: T1, lastCheckedAt: T2, lastValue: 35.44, snapshotAt: T2 };
  assert.deepEqual(alertStatusLines(alert('USDTRYZ2026', { state }), T2), [
    'Above 35.00% since 11:20.',
    'Last checked 14:20 at 35.44%.',
  ]);
  const back: AlertState = {
    side: 'notPast',
    sinceAt: T3,
    previousSideSince: T1,
    previousSideUntil: T2,
    lastCheckedAt: T3,
    lastValue: 34.9,
    snapshotAt: T3,
  };
  assert.deepEqual(alertStatusLines(alert('USDTRYZ2026', { state: back }), T3), [
    'Not above 35.00% since 15:20 (above from 11:20).',
    'Went from above to not above between 14:20 and 15:20.',
    'Last checked 15:20 at 34.90%.',
  ]);
  const wentBelow: AlertState = { ...back, side: 'past' };
  assert.deepEqual(alertStatusLines(alert('USDTRYZ2026', { direction: 'below', threshold: 35.5, state: wentBelow }), T3), [
    'Below 35.50% since 15:20 (not below from 11:20).',
    'Went from not below to below between 14:20 and 15:20.',
    'Last checked 15:20 at 34.90%.',
  ]);
});

test('the condition reads e.g. "above 35.00%"', () => {
  setNumberSeparators(TR);
  try {
    assert.equal(conditionText({ direction: 'above', threshold: 35.5 }), 'above 35,50%');
  } finally {
    setNumberSeparators(DEFAULT_SEPARATORS);
  }
  assert.equal(conditionText({ direction: 'below', threshold: 30 }), 'below 30.00%');
});

test('the board lists every alert past its threshold in every market, in the file\'s order', () => {
  const snapshot = snapshotWith(T2, {
    USDTRYZ2026: { annualizedYieldPercent: 35.43543236628539, updatedAt: T2 },
    USDTRYF2027: { updatedAt: T1 },
    EURTRYZ2026: { updatedAt: '2026-12-01T18:09:00+03:00' },
  });
  const alerts = evaluateAlerts(
    [
      alert('XAUTRYZ2026', { direction: 'below', threshold: 50 }),
      alert('EURTRYZ2026', { threshold: 39 }),
      alert('USDTRYF2027'),
      alert('USDTRYZ2026'),
      alert('USDTRYG2027', { threshold: 40 }),
    ],
    snapshot,
  );
  assert.deepEqual(triggeredAlertRowsOf(snapshot, alerts), [
    {
      market: 'USDTRY',
      symbol: 'USDTRYZ2026',
      text: 'USDTRYZ2026 · above 35.00% · 35.44% at 14:20',
      accessibilityLabel: 'USDTRYZ2026, above 35.00%, 35.44% at 14:20',
    },
    {
      market: 'USDTRY',
      symbol: 'USDTRYF2027',
      text: 'USDTRYF2027 · above 35.00% · 35.70% at 11:20',
      accessibilityLabel: 'USDTRYF2027, above 35.00%, 35.70% at 11:20',
    },
    {
      market: 'EURTRY',
      symbol: 'EURTRYZ2026',
      text: 'EURTRYZ2026 · above 39.00% · 39.49% at 1 Dec 2026 18:09',
      accessibilityLabel: 'EURTRYZ2026, above 39.00%, 39.49% at 1 Dec 2026 18:09',
    },
  ]);
  assert.deepEqual(triggeredAlertRowsOf(snapshot, []), []);
});
