import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { HttpStatusError, NetworkError, TimeoutError } from '../data/http.ts';
import { InvalidFundsDataError, parseFundsSnapshot, type Fund } from '../data/funds/schema.ts';
import {
  fundRowOf,
  fundRowsOf,
  fundsReducer,
  fundsViewOf,
  initialFundsState,
  sortFundsByOneYear,
  type FundsAction,
  type FundsState,
} from './funds.ts';
import { OFFLINE_NOTICE, REFRESH_FAILED_NOTICE } from './load-state.ts';

function snapshot(fetchedAt?: string) {
  const raw = JSON.parse(readFileSync(new URL('../data/funds/fixtures/funds.trimmed.json', import.meta.url), 'utf8'));
  if (fetchedAt !== undefined) raw.fetchedAt = fetchedAt;
  return parseFundsSnapshot(raw);
}

const FIXTURE = snapshot();

function fund(code: string, oneYear: number | null): Fund {
  return {
    code,
    name: code,
    umbrella: null,
    risk: null,
    returns: { '1m': null, '3m': null, '6m': null, '1y': oneYear, ytd: null, '3y': null, '5y': null },
    size: null,
  };
}

test('orders the fixture by 1-year return, missing ones last by code', () => {
  assert.deepEqual(
    sortFundsByOneYear(FIXTURE.funds).map((f) => `${f.code} ${f.returns['1y']}`),
    [
      'DHV 104.41',
      'PTO 69.4288',
      'AIS 45.6233',
      'AAL 39.1071',
      'AHU 33.4068',
      'AJK 23.7235',
      'IJB 18.8608',
      'AFO 1.5225',
      'AES 0',
      'BIY -22.4792',
      'BAG null',
      'BPV null',
    ],
  );
});

test('equal returns order by code, and sorting does not change its input', () => {
  const input = [fund('C', null), fund('B', 5), fund('A', null), fund('Z', 5), fund('Y', 6)];
  assert.deepEqual(sortFundsByOneYear(input).map((f) => f.code), ['Y', 'B', 'Z', 'A', 'C']);
  assert.deepEqual(input.map((f) => f.code), ['C', 'B', 'A', 'Z', 'Y']);
});

test('a row shows the published values, and "—" for missing ones', () => {
  const rows = fundRowsOf(FIXTURE);
  assert.equal(rows.length, 12);
  assert.deepEqual(rows[0], {
    code: 'DHV',
    name: FIXTURE.funds.find((f) => f.code === 'DHV')?.name,
    umbrella: 'Serbest Şemsiye Fonu',
    risk: 'Risk 7',
    oneYear: '104.41%',
    oneYearValue: 104.41,
    accessibilityLabel: `DHV, ${FIXTURE.funds.find((f) => f.code === 'DHV')?.name}. Risk 7. 1-year return 104.41%.`,
  });
  const biy = rows.find((row) => row.code === 'BIY');
  assert.equal(biy?.risk, '—');
  assert.equal(biy?.oneYear, '-22.48%');
  assert.match(biy?.accessibilityLabel ?? '', /\. Risk not published\. 1-year return -22\.48%\.$/);
  const bag = rows.find((row) => row.code === 'BAG');
  assert.equal(bag?.oneYear, '—');
  assert.match(bag?.accessibilityLabel ?? '', /\. Risk 4\. 1-year return not published\.$/);
  assert.equal(rows.find((row) => row.code === 'AES')?.oneYear, '0.00%');
  assert.equal(fundRowOf(fund('X', 1)).umbrella, '—');
});

function run(...actions: FundsAction[]): FundsState {
  return actions.reduce(fundsReducer, initialFundsState);
}

const cached = { snapshot: FIXTURE, savedAt: '2026-12-03T08:00:00.000Z' };

test('loading until the cache is read and the first fetch ends', () => {
  assert.deepEqual(fundsViewOf(initialFundsState), { kind: 'loading' });
  assert.deepEqual(fundsViewOf(run({ type: 'cache-read', cached: null }, { type: 'refresh-started' })), {
    kind: 'loading',
  });
});

test('the cached copy shows at once, before the refresh ends', () => {
  const view = fundsViewOf(run({ type: 'cache-read', cached }, { type: 'refresh-started' }));
  assert.deepEqual(view, { kind: 'list', snapshot: FIXTURE, notice: null });
});

test('a failed refresh over a cached copy shows a notice, not an error', () => {
  for (const [error, notice] of [
    [new NetworkError('offline', 'the fund data'), OFFLINE_NOTICE],
    [new TimeoutError(10_000), OFFLINE_NOTICE],
    [new HttpStatusError(500), REFRESH_FAILED_NOTICE],
    [new InvalidFundsDataError('funds', 'must be a list'), REFRESH_FAILED_NOTICE],
  ] as const) {
    const view = fundsViewOf(run({ type: 'cache-read', cached }, { type: 'refresh-started' }, { type: 'refresh-failed', error }));
    assert.deepEqual(view, { kind: 'list', snapshot: FIXTURE, notice });
  }
});

test('a failed refresh with no cache is the error state; a retry that succeeds shows the list', () => {
  const failed = run(
    { type: 'cache-read', cached: null },
    { type: 'refresh-started' },
    { type: 'refresh-failed', error: new NetworkError('offline') },
  );
  assert.deepEqual(fundsViewOf(failed), {
    kind: 'error',
    message: "Can't reach the fund data. Check your connection and try again.",
  });
  const invalid = run({ type: 'cache-read', cached: null }, { type: 'refresh-failed', error: new InvalidFundsDataError('$', 'x') });
  assert.equal(fundsViewOf(invalid).kind, 'error');
  assert.deepEqual(
    fundsViewOf([{ type: 'refresh-started' }, { type: 'refresh-succeeded', snapshot: FIXTURE }].reduce<FundsState>(
      (state, action) => fundsReducer(state, action as FundsAction),
      failed,
    )),
    { kind: 'list', snapshot: FIXTURE, notice: null },
  );
});

test('an older fetched copy does not replace a newer cached one', () => {
  const older = snapshot('2026-12-02T07:00:00Z');
  const state = run({ type: 'cache-read', cached }, { type: 'refresh-succeeded', snapshot: older });
  assert.equal(state.snapshot, FIXTURE);
});
