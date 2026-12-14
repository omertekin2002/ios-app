import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  setContractAlert,
  setSpotAlert,
  type Alert,
  type AlertState,
  type ContractAlert,
  type SpotAlert,
} from '../data/market/alerts.ts';
import { parseMarketSnapshot, type Contract, type MarketSnapshot, type Spot } from '../data/market/schema.ts';
import { alertNotificationOf, newlyPastAlerts } from './alert-notifications.ts';
import { evaluateAlerts } from './alerts.ts';
import { DEFAULT_SEPARATORS } from './separators.ts';

const FIXTURE = parseMarketSnapshot(
  JSON.parse(readFileSync(new URL('../data/market/fixtures/market.v4.json', import.meta.url), 'utf8')),
);

const EN = DEFAULT_SEPARATORS;
const TR = { decimal: ',', grouping: '.' };

/** The fixture generated at `generatedAt`, with USD/TRY's contracts and spot changed as given. */
function snapshotWith(
  generatedAt: string,
  contracts: Record<string, Partial<Contract>> = {},
  spot: Partial<Spot> = {},
): MarketSnapshot {
  const markets = Object.fromEntries(
    Object.entries(FIXTURE.markets).map(([key, market]) => [
      key,
      key !== 'USDTRY'
        ? market
        : {
            ...market,
            spot: { ...market.spot, ...spot },
            contracts: market.contracts.map((c) => ({ ...c, ...(contracts[c.symbol] ?? {}) })),
          },
    ]),
  );
  return { ...FIXTURE, generatedAt, markets };
}

const T1 = '2026-12-02T11:20:00+03:00';
const T2 = '2026-12-02T14:20:00+03:00';
const G1 = '2026-12-02T11:22:00+03:00';
const G2 = '2026-12-02T14:22:00+03:00';

function stateAt(side: AlertState['side'], value: number, at = T1, snapshotAt = G1): AlertState {
  return { side, sinceAt: at, lastCheckedAt: at, lastValue: value, snapshotAt };
}

function contractAlert(overrides: Partial<ContractAlert> = {}): ContractAlert {
  return {
    kind: 'contract-yield',
    market: 'USDTRY',
    symbol: 'USDTRYZ2026',
    direction: 'above',
    threshold: 35,
    state: stateAt('notPast', 34.9),
    ...overrides,
  };
}

function spotAlert(overrides: Partial<SpotAlert> = {}): SpotAlert {
  return {
    kind: 'spot-price',
    market: 'USDTRY',
    direction: 'above',
    threshold: 51.5,
    state: stateAt('notPast', 51.2),
    ...overrides,
  };
}

/** Checks `before` against `snapshot` and returns what would be posted. */
function notified(before: readonly Alert[], snapshot: MarketSnapshot, separators = EN) {
  return newlyPastAlerts(before, evaluateAlerts(before, snapshot), snapshot, separators);
}

const YIELD_PAST = snapshotWith(G2, { USDTRYZ2026: { annualizedYieldPercent: 35.44, updatedAt: T2 } });
const SPOT_PAST = snapshotWith(G2, {}, { last: 51.51234, updatedAt: T2 });

test('a contract alert going from not past to past notifies, with its yield and time', () => {
  assert.deepEqual(notified([contractAlert()], YIELD_PAST), [
    {
      id: `vade.alert:contract:USDTRY:USDTRYZ2026:${T2}`,
      title: 'USDTRYZ2026 annual yield above 35.00%',
      body: '35.44% in the 14:20 futuresyield data.',
      path: '/contract/USDTRY/USDTRYZ2026',
    },
  ]);
});

test('a spot alert going from not past to past notifies, in the market\'s price digits', () => {
  assert.deepEqual(notified([spotAlert()], SPOT_PAST), [
    {
      id: `vade.alert:spot:USDTRY:${T2}`,
      title: 'USD/TRY spot above 51.5000',
      body: '51.5123 in the 14:20 futuresyield data.',
      path: '/spot/USDTRY',
    },
  ]);
});

test('a below alert notifies when the value drops under its threshold', () => {
  const before = [contractAlert({ direction: 'below', threshold: 35, state: stateAt('notPast', 35.2) })];
  const snapshot = snapshotWith(G2, { USDTRYZ2026: { annualizedYieldPercent: 34.81, updatedAt: T2 } });
  assert.deepEqual(
    notified(before, snapshot).map((n) => [n.title, n.body]),
    [['USDTRYZ2026 annual yield below 35.00%', '34.81% in the 14:20 futuresyield data.']],
  );
});

test('only the alerts that crossed notify, in the alerts\' order', () => {
  const before: Alert[] = [
    contractAlert({ symbol: 'USDTRYF2027', threshold: 40 }),
    spotAlert(),
    contractAlert(),
  ];
  const snapshot = snapshotWith(
    G2,
    { USDTRYZ2026: { annualizedYieldPercent: 35.44, updatedAt: T2 }, USDTRYF2027: { annualizedYieldPercent: 36, updatedAt: T2 } },
    { last: 51.6, updatedAt: T2 },
  );
  assert.deepEqual(
    notified(before, snapshot).map((n) => n.title),
    ['USD/TRY spot above 51.5000', 'USDTRYZ2026 annual yield above 35.00%'],
  );
});

test('a first check does not notify, even past the threshold', () => {
  assert.deepEqual(notified([contractAlert({ state: null })], YIELD_PAST), []);
  assert.deepEqual(notified([spotAlert({ state: null })], SPOT_PAST), []);
});

test('a change from past to not past does not notify', () => {
  const before = [contractAlert({ state: stateAt('past', 35.6) })];
  const snapshot = snapshotWith(G2, { USDTRYZ2026: { annualizedYieldPercent: 34.9, updatedAt: T2 } });
  const after = evaluateAlerts(before, snapshot);
  assert.equal(after[0]?.state?.side, 'notPast');
  assert.deepEqual(newlyPastAlerts(before, after, snapshot, EN), []);
});

test('an unchanged state does not notify: still past, still not past, or the same array', () => {
  const stillPast = [contractAlert({ state: stateAt('past', 35.2) })];
  assert.deepEqual(notified(stillPast, YIELD_PAST), []);
  const stillNotPast = [contractAlert({ threshold: 36 })];
  assert.deepEqual(notified(stillNotPast, YIELD_PAST), []);
  const same = [contractAlert({ state: stateAt('past', 35.2) })];
  assert.deepEqual(newlyPastAlerts(same, same, YIELD_PAST, EN), []);
});

test('a snapshot that is not newer than the last one checked does not notify', () => {
  const before = [contractAlert({ state: stateAt('notPast', 34.9, T1, G2) })];
  const sameTime = snapshotWith(G2, { USDTRYZ2026: { annualizedYieldPercent: 35.44, updatedAt: T2 } });
  const older = snapshotWith(G1, { USDTRYZ2026: { annualizedYieldPercent: 35.44, updatedAt: T2 } });
  assert.deepEqual(notified(before, sameTime), []);
  assert.deepEqual(notified(before, older), []);
});

test('posting the same crossing again gives the same id; checking the same file again posts nothing', () => {
  const before = [contractAlert()];
  const after = evaluateAlerts(before, YIELD_PAST);
  const first = newlyPastAlerts(before, after, YIELD_PAST, EN);
  // A save that failed: the next session starts from the old state and sees the same crossing.
  const again = newlyPastAlerts(before, evaluateAlerts(before, YIELD_PAST), YIELD_PAST, EN);
  assert.equal(first.length, 1);
  assert.deepEqual(again.map((n) => n.id), first.map((n) => n.id));
  // The same file delivered again (a refresh with no change): nothing.
  assert.deepEqual(notified(after, YIELD_PAST), []);
  // A later crossing of the same alert has its own id.
  const back = snapshotWith('2026-12-02T15:22:00+03:00', { USDTRYZ2026: { annualizedYieldPercent: 34.9, updatedAt: '2026-12-02T15:20:00+03:00' } });
  const notPastAgain = evaluateAlerts(after, back);
  const pastAgain = snapshotWith('2026-12-02T16:22:00+03:00', { USDTRYZ2026: { annualizedYieldPercent: 35.1, updatedAt: '2026-12-02T16:20:00+03:00' } });
  const second = notified(notPastAgain, pastAgain);
  assert.deepEqual(second.map((n) => n.id), ['vade.alert:contract:USDTRY:USDTRYZ2026:2026-12-02T16:20:00+03:00']);
  assert.notEqual(second[0]?.id, first[0]?.id);
});

test('an alert exactly at its threshold does not notify (the strict rule)', () => {
  const atThreshold = snapshotWith(G2, { USDTRYZ2026: { annualizedYieldPercent: 35, updatedAt: T2 } });
  assert.deepEqual(notified([contractAlert()], atThreshold), []);
  const spotAt = snapshotWith(G2, {}, { last: 51.5, updatedAt: T2 });
  assert.deepEqual(notified([spotAlert()], spotAt), []);
  const below = [contractAlert({ direction: 'below', state: stateAt('notPast', 35.2) })];
  assert.deepEqual(notified(below, atThreshold), []);
});

test('a missing yield does not notify', () => {
  const missing = snapshotWith(G2, { USDTRYZ2026: { annualizedYieldPercent: null, updatedAt: T2 } });
  assert.deepEqual(notified([contractAlert()], missing), []);
  const delisted = { ...snapshotWith(G2), markets: { ...FIXTURE.markets, USDTRY: { ...FIXTURE.markets.USDTRY!, contracts: [] } } };
  assert.deepEqual(notified([contractAlert()], delisted), []);
});

test('saving or replacing an alert does not notify', () => {
  // A new alert, then checked: its first check.
  const added = setContractAlert([], { market: 'USDTRY', symbol: 'USDTRYZ2026', direction: 'above', threshold: 35 });
  assert.deepEqual(newlyPastAlerts([], evaluateAlerts(added, YIELD_PAST), YIELD_PAST, EN), []);
  // A not-past alert replaced with a lower threshold that the same snapshot is past.
  const before = [contractAlert({ threshold: 36 })];
  const replaced = evaluateAlerts(
    setContractAlert(before, { market: 'USDTRY', symbol: 'USDTRYZ2026', direction: 'above', threshold: 35 }),
    YIELD_PAST,
  );
  assert.equal(replaced[0]?.state?.side, 'past');
  assert.deepEqual(newlyPastAlerts(before, replaced, YIELD_PAST, EN), []);
  const spotBefore = [spotAlert({ threshold: 52 })];
  const spotReplaced = evaluateAlerts(setSpotAlert(spotBefore, { market: 'USDTRY', direction: 'above', threshold: 51.5 }), SPOT_PAST);
  assert.deepEqual(newlyPastAlerts(spotBefore, spotReplaced, SPOT_PAST, EN), []);
});

test('the title and body use the device\'s separators (tr-TR and en-US)', () => {
  const contract = notified([contractAlert({ threshold: 35.5 })], snapshotWith(G2, { USDTRYZ2026: { annualizedYieldPercent: 35.5412, updatedAt: T2 } }), TR);
  assert.deepEqual(contract.map((n) => [n.title, n.body]), [['USDTRYZ2026 annual yield above 35,50%', '35,54% in the 14:20 futuresyield data.']]);
  const spot = notified([spotAlert()], SPOT_PAST, TR);
  assert.deepEqual(spot.map((n) => [n.title, n.body]), [['USD/TRY spot above 51,5000', '51,5123 in the 14:20 futuresyield data.']]);

  // A gold market's grouping: thousands separators follow the device too.
  const xau = FIXTURE.markets.XAUTRY!;
  const gold: SpotAlert = { kind: 'spot-price', market: 'XAUTRY', direction: 'above', threshold: 6000, state: stateAt('notPast', 5900) };
  const goldPast = { ...snapshotWith(G2), markets: { ...FIXTURE.markets, XAUTRY: { ...xau, spot: { ...xau.spot, last: 6012.5, updatedAt: T2 } } } };
  const digits = xau.priceDigits;
  const zeros = digits > 0 ? `.${'0'.repeat(digits)}` : '';
  const half = digits > 0 ? `.5${'0'.repeat(digits - 1)}` : '';
  assert.deepEqual(notified([gold], goldPast, EN).map((n) => [n.title, n.body]), [
    [`${xau.pair} spot above 6,000${zeros}`, `6,012${half} in the 14:20 futuresyield data.`],
  ]);
  assert.deepEqual(notified([gold], goldPast, TR).map((n) => [n.title, n.body]), [
    [`${xau.pair} spot above 6.000${zeros.replace('.', ',')}`, `6.012${half.replace('.', ',')} in the 14:20 futuresyield data.`],
  ]);
});

test('a value that would read as the threshold gets the digits that show its side', () => {
  const close = snapshotWith(G2, { USDTRYZ2026: { annualizedYieldPercent: 35.001, updatedAt: T2 } });
  assert.deepEqual(notified([contractAlert()], close).map((n) => n.body), ['35.001% in the 14:20 futuresyield data.']);
});

test('a crossing published on an earlier date writes the date with the time', () => {
  const yesterday = '2026-12-01T18:09:00+03:00';
  const before = [contractAlert({ state: stateAt('notPast', 34.9, '2026-12-01T17:00:00+03:00', '2026-12-01T17:05:00+03:00') })];
  const snapshot = snapshotWith(G2, { USDTRYZ2026: { annualizedYieldPercent: 35.44, updatedAt: yesterday } });
  assert.deepEqual(notified(before, snapshot).map((n) => n.body), ['35.44% in the 1 Dec 2026 18:09 futuresyield data.']);
});

test('each notification carries its alert\'s screen; a symbol that needs encoding is encoded', () => {
  const past = stateAt('past', 35.44, T2, G2);
  assert.equal(alertNotificationOf(contractAlert({ state: past }), YIELD_PAST, EN)?.path, '/contract/USDTRY/USDTRYZ2026');
  assert.equal(alertNotificationOf(spotAlert({ state: past }), SPOT_PAST, EN)?.path, '/spot/USDTRY');
  const odd = alertNotificationOf(contractAlert({ symbol: 'USD/TRY Z26', state: past }), YIELD_PAST, EN);
  assert.equal(odd?.path, '/contract/USDTRY/USD%2FTRY%20Z26');
  // The path is added; id, title and body read as before.
  assert.equal(odd?.id, `vade.alert:contract:USDTRY:USD/TRY Z26:${T2}`);
  assert.equal(odd?.title, 'USD/TRY Z26 annual yield above 35.00%');
});

test('alertNotificationOf gives nothing for an alert that is not past', () => {
  assert.equal(alertNotificationOf(contractAlert(), YIELD_PAST, EN), null);
  assert.equal(alertNotificationOf(contractAlert({ state: null }), YIELD_PAST, EN), null);
});
