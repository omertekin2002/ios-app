import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import type { AlertState, ContractAlert, SpotAlert } from '../data/market/alerts.ts';
import { parseMarketSnapshot, type Contract, type MarketSnapshot, type Spot } from '../data/market/schema.ts';
import {
  alertStatusLines,
  conditionText,
  evaluateAlert,
  evaluateAlerts,
  formatAlertTime,
  formatAlertValue,
  formatPriceThreshold,
  formatSpotAlertValue,
  formatThreshold,
  isPast,
  marketOf,
  NOT_CHECKED_YET,
  parseThreshold,
  spotAlertButtonOf,
  spotName,
  thresholdExample,
  thresholdInputText,
  triggeredAlertRowsOf,
} from './alerts.ts';
import { spotUpdatedText } from './board.ts';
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

// ---------------------------------------------------------------------------------------------
// Spot price alerts
// ---------------------------------------------------------------------------------------------

/** The fixture with `generatedAt` and the given markets' spot fields changed. */
function snapshotWithSpot(generatedAt: string, spots: Record<string, Partial<Spot>> = {}, base: MarketSnapshot = FIXTURE): MarketSnapshot {
  const markets = Object.fromEntries(
    Object.entries(base.markets).map(([key, market]) => [key, { ...market, spot: { ...market.spot, ...(spots[key] ?? {}) } }]),
  );
  return { ...base, generatedAt, markets };
}

function spot(market: string, overrides: Partial<SpotAlert> = {}): SpotAlert {
  return { kind: 'spot-price', market, direction: 'above', threshold: 51, state: null, ...overrides };
}

test('a spot threshold is read as a price: no %, and prompts that ask for a price', () => {
  assert.deepEqual(parseThreshold('51.5', DEFAULT_SEPARATORS, 'price'), { ok: true, value: 51.5 });
  assert.deepEqual(parseThreshold('51,5', TR, 'price'), { ok: true, value: 51.5 });
  assert.deepEqual(parseThreshold('5.900,25', TR, 'price'), { ok: true, value: 5900.25 });
  assert.deepEqual(parseThreshold('5,900.25', DEFAULT_SEPARATORS, 'price'), { ok: true, value: 5900.25 });
  assert.deepEqual(parseThreshold('', DEFAULT_SEPARATORS, 'price'), { ok: false, reason: 'Enter a spot price, e.g. 51.5.' });
  assert.deepEqual(parseThreshold(' ', TR, 'price'), { ok: false, reason: 'Enter a spot price, e.g. 51,5.' });
  assert.deepEqual(parseThreshold('51.5', TR, 'price'), { ok: false, reason: 'Write decimals with “,”, e.g. 51,5.' });
  assert.deepEqual(parseThreshold('51%', DEFAULT_SEPARATORS, 'price'), { ok: false, reason: 'Enter a number, e.g. 51.5.' });
  assert.deepEqual(parseThreshold('fifty', DEFAULT_SEPARATORS, 'price'), { ok: false, reason: 'Enter a number, e.g. 51.5.' });
  assert.equal(thresholdExample('price', TR), '51,5');
  assert.equal(thresholdExample('yield', DEFAULT_SEPARATORS), '35.5');
  // A yield still takes a trailing %.
  assert.deepEqual(parseThreshold('35.5%', DEFAULT_SEPARATORS), { ok: true, value: 35.5 });
});

test('a spot threshold is written in the market\'s price digits, with more only when typed so', () => {
  assert.equal(formatPriceThreshold(51, 4, DEFAULT_SEPARATORS), '51.0000');
  assert.equal(formatPriceThreshold(51.5, 4, TR), '51,5000');
  assert.equal(formatPriceThreshold(51.12345, 4, DEFAULT_SEPARATORS), '51.12345');
  assert.equal(formatPriceThreshold(5900, 2, DEFAULT_SEPARATORS), '5,900.00');
  assert.equal(formatPriceThreshold(5900, 2, TR), '5.900,00');
  assert.equal(formatPriceThreshold(5900.125, 2, TR), '5.900,125');
  // A market the file doesn't list: the threshold's own decimals, at least two.
  assert.equal(formatPriceThreshold(51, null, DEFAULT_SEPARATORS), '51.00');
  assert.equal(formatPriceThreshold(51.125, null, DEFAULT_SEPARATORS), '51.125');
});

test('a spot price near its threshold shows enough digits to explain the result', () => {
  assert.equal(formatSpotAlertValue(51.2345, 51, 4, DEFAULT_SEPARATORS), '51.2345');
  assert.equal(formatSpotAlertValue(50.99996, 51, 4, DEFAULT_SEPARATORS), '50.99996');
  assert.equal(formatSpotAlertValue(51, 51, 4, DEFAULT_SEPARATORS), '51.0000');
  assert.equal(formatSpotAlertValue(5890.61268744239, 5900, 2, DEFAULT_SEPARATORS), '5,890.61');
  assert.equal(formatSpotAlertValue(5900.004, 5900, 2, DEFAULT_SEPARATORS), '5,900.004');
  assert.equal(formatSpotAlertValue(5900.004, 5900, 2, TR), '5.900,004');
  assert.equal(formatSpotAlertValue(51.12344, 51.12345, 4, TR), '51,12344');
});

test('a spot alert is checked against the published spot last and its updated_at', () => {
  const snapshot = snapshotWithSpot(T2, { USDTRY: { last: 51.2345, updatedAt: T1 } });
  const checked = evaluateAlert(spot('USDTRY'), snapshot);
  assert.deepEqual(checked.state, { side: 'past', sinceAt: T1, lastCheckedAt: T1, lastValue: 51.2345, snapshotAt: T2 });
  assert.equal(checked.kind, 'spot-price');
  // No spot time: the snapshot's generated_at.
  const noTime = evaluateAlert(spot('USDTRY'), snapshotWithSpot(T2, { USDTRY: { last: 50.5, updatedAt: null } }));
  assert.deepEqual(noTime.state, { side: 'notPast', sinceAt: T2, lastCheckedAt: T2, lastValue: 50.5, snapshotAt: T2 });
});

test('a spot exactly at the threshold has passed neither above nor below', () => {
  const snapshot = snapshotWithSpot(T2, { USDTRY: { last: 51 } });
  assert.equal(evaluateAlert(spot('USDTRY'), snapshot).state?.side, 'notPast');
  assert.equal(evaluateAlert(spot('USDTRY', { direction: 'below' }), snapshot).state?.side, 'notPast');
  assert.equal(evaluateAlert(spot('USDTRY', { direction: 'below' }), snapshotWithSpot(T2, { USDTRY: { last: 50.9999 } })).state?.side, 'past');
});

test('a market the file doesn\'t list, or a spot that isn\'t a finite number, changes nothing', () => {
  const missing = spot('GBPTRY');
  assert.equal(evaluateAlert(missing, snapshotWithSpot(T2)), missing);
  const proto = spot('constructor');
  assert.equal(evaluateAlert(proto, snapshotWithSpot(T2)), proto);
  const fresh = spot('USDTRY');
  for (const last of [Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(evaluateAlert(fresh, snapshotWithSpot(T2, { USDTRY: { last } })), fresh);
  }
  const past = spot('GBPTRY', { state: { side: 'past', sinceAt: T1, lastCheckedAt: T1, lastValue: 60, snapshotAt: T1 } });
  assert.deepEqual(triggeredAlertRowsOf(snapshotWithSpot(T2), [past]), []);
  assert.equal(marketOf(FIXTURE, 'constructor'), null);
});

test('a snapshot not newer than the last one checked leaves a spot alert unchanged', () => {
  const first = evaluateAlert(spot('USDTRY'), snapshotWithSpot(T2, { USDTRY: { last: 52, updatedAt: T2 } }));
  for (const generatedAt of [T2, T1]) {
    const moved = snapshotWithSpot(generatedAt, { USDTRY: { last: 50, updatedAt: T3 } });
    assert.equal(evaluateAlert(first, moved), first);
  }
  const back = evaluateAlert(first, snapshotWithSpot(T3, { USDTRY: { last: 50.5, updatedAt: T3 } }));
  assert.deepEqual(back.state, {
    side: 'notPast',
    sinceAt: T3,
    previousSideSince: T2,
    previousSideUntil: T2,
    lastCheckedAt: T3,
    lastValue: 50.5,
    snapshotAt: T3,
  });
});

test('spot and contract alerts are checked together against the one snapshot', () => {
  const snapshot = snapshotWithSpot(T2);
  const alerts = [alert('USDTRYZ2026'), spot('USDTRY', { threshold: 50 }), spot('XAUTRY', { direction: 'below', threshold: 5000 })];
  const checked = evaluateAlerts(alerts, snapshot);
  assert.deepEqual(checked.map((a) => [a.kind, a.state?.side]), [
    ['contract-yield', 'past'],
    ['spot-price', 'past'],
    ['spot-price', 'notPast'],
  ]);
  assert.equal(evaluateAlerts(checked, snapshot), checked);
});

test('a spot alert\'s condition and status are written in the market\'s price digits', () => {
  setNumberSeparators(DEFAULT_SEPARATORS);
  assert.equal(conditionText(spot('USDTRY'), 4), 'above 51.0000');
  assert.equal(conditionText(spot('XAUTRY', { direction: 'below', threshold: 5900 }), 2), 'below 5,900.00');
  assert.deepEqual(alertStatusLines(spot('USDTRY'), T2, 4), [NOT_CHECKED_YET]);
  const state: AlertState = { side: 'past', sinceAt: T1, lastCheckedAt: T2, lastValue: 51.2345, snapshotAt: T2 };
  assert.deepEqual(alertStatusLines(spot('USDTRY', { state }), T2, 4), ['Above 51.0000 since 11:20.', 'Last checked 14:20 at 51.2345.']);
  const back: AlertState = { side: 'notPast', sinceAt: T3, previousSideSince: T1, previousSideUntil: T2, lastCheckedAt: T3, lastValue: 50.99996, snapshotAt: T3 };
  assert.deepEqual(alertStatusLines(spot('USDTRY', { state: back }), T3, 4), [
    'Not above 51.0000 since 15:20 (above from 11:20).',
    'Went from above to not above between 14:20 and 15:20.',
    'Last checked 15:20 at 50.99996.',
  ]);
  setNumberSeparators(TR);
  try {
    assert.deepEqual(alertStatusLines(spot('XAUTRY', { threshold: 5900, state: { ...state, lastValue: 5900.004 } }), T2, 2), [
      'Above 5.900,00 since 11:20.',
      'Last checked 14:20 at 5.900,004.',
    ]);
  } finally {
    setNumberSeparators(DEFAULT_SEPARATORS);
  }
});

test('the board lists spot alerts with contract alerts: by market order, the spot first in its market', () => {
  setNumberSeparators(DEFAULT_SEPARATORS);
  const snapshot = snapshotWith(
    T2,
    { USDTRYZ2026: { annualizedYieldPercent: 35.43543236628539, updatedAt: T2 }, EURTRYZ2026: { updatedAt: '2026-12-01T18:09:00+03:00' } },
    snapshotWithSpot(T2, { USDTRY: { last: 51.2345, updatedAt: T2 } }),
  );
  const alerts = evaluateAlerts(
    [
      spot('XAUTRY', { direction: 'below', threshold: 5900 }),
      alert('EURTRYZ2026', { threshold: 39 }),
      spot('EURTRY', { threshold: 60 }),
      alert('USDTRYZ2026'),
      spot('USDTRY'),
    ],
    snapshot,
  );
  assert.deepEqual(triggeredAlertRowsOf(snapshot, alerts), [
    {
      market: 'USDTRY',
      symbol: null,
      text: 'USD/TRY spot · above 51.0000 · 51.2345 at 14:20',
      accessibilityLabel: 'USD/TRY spot, above 51.0000, 51.2345 at 14:20',
    },
    {
      market: 'USDTRY',
      symbol: 'USDTRYZ2026',
      text: 'USDTRYZ2026 · above 35.00% · 35.44% at 14:20',
      accessibilityLabel: 'USDTRYZ2026, above 35.00%, 35.44% at 14:20',
    },
    {
      market: 'EURTRY',
      symbol: 'EURTRYZ2026',
      text: 'EURTRYZ2026 · above 39.00% · 39.49% at 1 Dec 2026 18:09',
      accessibilityLabel: 'EURTRYZ2026, above 39.00%, 39.49% at 1 Dec 2026 18:09',
    },
    {
      market: 'XAUTRY',
      symbol: null,
      text: 'XAU/TRY spot · below 5,900.00 · 5,890.61 at 07:30',
      accessibilityLabel: 'XAU/TRY spot, below 5,900.00, 5,890.61 at 07:30',
    },
  ]);
});

test('the board\'s spot alert button names the market, and the alert when one is set', () => {
  setNumberSeparators(DEFAULT_SEPARATORS);
  const usd = FIXTURE.markets.USDTRY!;
  assert.deepEqual(spotAlertButtonOf(usd, null), { set: false, text: 'Spot alert', accessibilityLabel: 'Spot alert for USD/TRY' });
  assert.deepEqual(spotAlertButtonOf(usd, spot('USDTRY')), {
    set: true,
    text: 'Alert: above 51.0000',
    accessibilityLabel: 'Spot alert for USD/TRY, above 51.0000',
  });
  setNumberSeparators(TR);
  try {
    assert.equal(spotAlertButtonOf(FIXTURE.markets.XAUTRY!, spot('XAUTRY', { direction: 'below', threshold: 5800.5 })).text, 'Alert: below 5.800,50');
  } finally {
    setNumberSeparators(DEFAULT_SEPARATORS);
  }
  assert.equal(spotName('USD/TRY'), 'USD/TRY spot');
});

test('the spot screen says when the spot was published', () => {
  assert.equal(spotUpdatedText(FIXTURE.markets.USDTRY!), 'Updated 2026-12-01 18:00 (UTC+03:00).');
  assert.equal(spotUpdatedText({ spot: { last: 1, changePercent: null, updatedAt: null } }), 'Update time not published.');
});

test('a side change whose published time does not run forward records the new side without an interval', () => {
  // A newer file can quote an older spot bar (aligned to the last futures trade) than the one before it.
  const latest = evaluateAlert(spot('USDTRY', { threshold: 50.84 }), snapshotWithSpot(T2, { USDTRY: { last: 50.85399, updatedAt: '2026-12-02T07:30:00+03:00' } }));
  assert.equal(latest.state?.side, 'past');
  const aligned = evaluateAlert(latest, snapshotWithSpot(T3, { USDTRY: { last: 50.83667, updatedAt: '2026-12-01T18:00:00+03:00' } }));
  assert.deepEqual(aligned.state, {
    side: 'notPast',
    sinceAt: '2026-12-01T18:00:00+03:00',
    lastCheckedAt: '2026-12-01T18:00:00+03:00',
    lastValue: 50.83667,
    snapshotAt: T3,
  });
  assert.deepEqual(alertStatusLines(aligned, T3, 4), ['Not above 50.8400 since 1 Dec 2026 18:00.', 'Last checked 1 Dec 2026 18:00 at 50.8367.']);
  // The same published time on the other side: no interval either.
  const sameTime = evaluateAlert(latest, snapshotWithSpot(T3, { USDTRY: { last: 50.8, updatedAt: '2026-12-02T07:30:00+03:00' } }));
  assert.equal(sameTime.state?.previousSideSince, undefined);
  assert.equal(sameTime.state?.side, 'notPast');
});
