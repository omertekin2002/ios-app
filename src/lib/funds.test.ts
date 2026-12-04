import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { HttpStatusError, NetworkError, TimeoutError } from '../data/http.ts';
import { InvalidFundsDataError, parseFundsSnapshot, type Fund } from '../data/funds/schema.ts';
import {
  DEFAULT_HORIZON,
  filterFunds,
  foldForSearch,
  fundCountText,
  fundRowOf,
  fundRowsOf,
  fundsReducer,
  fundsViewOf,
  horizonTabsOf,
  initialFundsState,
  isActiveQuery,
  matchesFundQuery,
  noMatchText,
  RETURN_HORIZONS,
  sortFundsBy,
  type FundsAction,
  type FundsState,
  type ReturnHorizon,
} from './funds.ts';
import { OFFLINE_NOTICE, REFRESH_FAILED_NOTICE } from './load-state.ts';

function snapshot(fetchedAt?: string) {
  const raw = JSON.parse(readFileSync(new URL('../data/funds/fixtures/funds.trimmed.json', import.meta.url), 'utf8'));
  if (fetchedAt !== undefined) raw.fetchedAt = fetchedAt;
  return parseFundsSnapshot(raw);
}

const FIXTURE = snapshot();

function fund(code: string, oneYear: number | null, name = code): Fund {
  return {
    code,
    name,
    umbrella: null,
    risk: null,
    returns: { '1m': null, '3m': null, '6m': null, '1y': oneYear, ytd: null, '3y': null, '5y': null },
    size: null,
  };
}

function codes(funds: readonly Fund[]): string[] {
  return funds.map((f) => f.code);
}

test('orders the fixture by 1-year return, missing ones last by code', () => {
  assert.deepEqual(
    sortFundsBy(FIXTURE.funds, '1y').map((f) => `${f.code} ${f.returns['1y']}`),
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
  assert.deepEqual(sortFundsBy(input, '1y').map((f) => f.code), ['Y', 'B', 'Z', 'A', 'C']);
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
    returnText: '104.41%',
    returnValue: 104.41,
    horizonLabel: '1 yr',
    accessibilityLabel: `DHV, ${FIXTURE.funds.find((f) => f.code === 'DHV')?.name}. Risk 7. 1-year return 104.41%.`,
  });
  const biy = rows.find((row) => row.code === 'BIY');
  assert.equal(biy?.risk, '—');
  assert.equal(biy?.returnText, '-22.48%');
  assert.match(biy?.accessibilityLabel ?? '', /\. Risk not published\. 1-year return -22\.48%\.$/);
  const bag = rows.find((row) => row.code === 'BAG');
  assert.equal(bag?.returnText, '—');
  assert.match(bag?.accessibilityLabel ?? '', /\. Risk 4\. 1-year return not published\.$/);
  assert.equal(rows.find((row) => row.code === 'AES')?.returnText, '0.00%');
  assert.equal(fundRowOf(fund('X', 1)).umbrella, '—');
});

test('each horizon sorts by its own published return, missing last by code', () => {
  const expected: Record<ReturnHorizon, string[]> = {
    '1m': ['BIY', 'DHV', 'IJB', 'BAG', 'AIS', 'BPV', 'AJK', 'AAL', 'PTO', 'AES', 'AHU', 'AFO'],
    '3m': ['AIS', 'AAL', 'IJB', 'AJK', 'PTO', 'AHU', 'AES', 'BAG', 'AFO', 'DHV', 'BIY', 'BPV'],
    '6m': ['PTO', 'AIS', 'IJB', 'AAL', 'AJK', 'AHU', 'BAG', 'AES', 'AFO', 'DHV', 'BIY', 'BPV'],
    ytd: ['DHV', 'PTO', 'AIS', 'AAL', 'AHU', 'AJK', 'IJB', 'AES', 'AFO', 'BIY', 'BAG', 'BPV'],
    '1y': ['DHV', 'PTO', 'AIS', 'AAL', 'AHU', 'AJK', 'IJB', 'AFO', 'AES', 'BIY', 'BAG', 'BPV'],
    // Five funds have no 3- or 5-year return: they come last, by code.
    '3y': ['AAL', 'AHU', 'AIS', 'AFO', 'IJB', 'AJK', 'AES', 'BAG', 'BIY', 'BPV', 'DHV', 'PTO'],
    '5y': ['AFO', 'AHU', 'AAL', 'AIS', 'IJB', 'AJK', 'AES', 'BAG', 'BIY', 'BPV', 'DHV', 'PTO'],
  };
  for (const { key } of RETURN_HORIZONS) {
    assert.deepEqual(codes(sortFundsBy(FIXTURE.funds, key)), expected[key], key);
  }
});

test('equal returns on any horizon order by code', () => {
  const withThreeMonth = (code: string, value: number | null): Fund => {
    const f = fund(code, 1);
    return { ...f, returns: { ...f.returns, '3m': value } };
  };
  const input = [withThreeMonth('C', null), withThreeMonth('B', 5), withThreeMonth('A', null), withThreeMonth('Z', 5), withThreeMonth('Y', 6)];
  assert.deepEqual(codes(sortFundsBy(input, '3m')), ['Y', 'B', 'Z', 'A', 'C']);
  // Every fund has the same 1-year return, so the 1-year order is the code order.
  assert.deepEqual(codes(sortFundsBy(input, '1y')), ['A', 'B', 'C', 'Y', 'Z']);
});

test('the default horizon is 1 year, and the default rows are the 1-year order unfiltered', () => {
  assert.equal(DEFAULT_HORIZON, '1y');
  assert.deepEqual(fundRowsOf(FIXTURE), fundRowsOf(FIXTURE, '1y', ''));
  assert.deepEqual(codes(sortFundsBy(FIXTURE.funds, '1y')), fundRowsOf(FIXTURE).map((r) => r.code));
});

test('the horizon picker lists every horizon shortest first, with one selected', () => {
  const tabs = horizonTabsOf('3m');
  assert.deepEqual(
    tabs.map((t) => t.label),
    ['1 mo', '3 mo', '6 mo', 'YTD', '1 yr', '3 yr', '5 yr'],
  );
  assert.deepEqual(
    tabs.map((t) => t.key),
    ['1m', '3m', '6m', 'ytd', '1y', '3y', '5y'],
  );
  assert.deepEqual(tabs.filter((t) => t.selected).map((t) => t.key), ['3m']);
  assert.equal(tabs[1]?.accessibilityLabel, '3-month return');
  assert.equal(tabs[3]?.accessibilityLabel, 'Year-to-date return');
  assert.equal(tabs[6]?.accessibilityLabel, '5-year return');
});

test("a row shows the chosen horizon's published value and label, and names it to VoiceOver", () => {
  const dhv = FIXTURE.funds.find((f) => f.code === 'DHV') as Fund;
  const cases: [ReturnHorizon, string, string, string][] = [
    ['1m', '8.08%', '1 mo', '1-month return 8.08%.'],
    ['3m', '-16.66%', '3 mo', '3-month return -16.66%.'],
    ['6m', '-25.84%', '6 mo', '6-month return -25.84%.'],
    ['ytd', '69.56%', 'YTD', 'Year-to-date return 69.56%.'],
    ['1y', '104.41%', '1 yr', '1-year return 104.41%.'],
    ['3y', '—', '3 yr', '3-year return not published.'],
    ['5y', '—', '5 yr', '5-year return not published.'],
  ];
  for (const [horizon, text, label, spoken] of cases) {
    const row = fundRowOf(dhv, horizon);
    assert.equal(row.returnText, text, horizon);
    assert.equal(row.returnValue, dhv.returns[horizon], horizon);
    assert.equal(row.horizonLabel, label, horizon);
    assert.equal(row.accessibilityLabel, `DHV, ${dhv.name}. Risk 7. ${spoken}`, horizon);
  }
  assert.deepEqual(fundRowOf(dhv), fundRowOf(dhv, '1y'));
});

test('search folds case with Turkish rules and Turkish letters', () => {
  assert.equal(foldForSearch('istanbul'), 'ISTANBUL');
  assert.equal(foldForSearch('İSTANBUL'), 'ISTANBUL');
  assert.equal(foldForSearch('ışık'), 'ISIK');
  assert.equal(foldForSearch('IŞIK'), 'ISIK');
  assert.equal(foldForSearch('Değişken Çağ Ölçü Üç'), 'DEGISKEN CAG OLCU UC');

  const istanbul = fund('IST', null, 'İSTANBUL PORTFÖY HİSSE FONU');
  const isik = fund('ISK', null, 'IŞIK PORTFÖY FONU');
  assert.ok(matchesFundQuery(istanbul, 'istanbul'));
  assert.ok(matchesFundQuery(istanbul, 'İstanbul'));
  assert.ok(matchesFundQuery(istanbul, 'ISTANBUL'));
  assert.ok(matchesFundQuery(istanbul, 'hisse'));
  // As designed: dotted and dotless I match each other, and ş/s, so a keyboard without Turkish
  // letters finds every fund.
  for (const query of ['ışık', 'IŞIK', 'ISIK', 'isik', 'Işık']) assert.ok(matchesFundQuery(isik, query), query);
  assert.ok(!matchesFundQuery(isik, 'istanbul'));
});

test('search matches the code or the name, and every word must match', () => {
  const funds = sortFundsBy(FIXTURE.funds, '1y');
  assert.deepEqual(codes(filterFunds(funds, 'deniz')), ['DHV']);
  assert.deepEqual(codes(filterFunds(funds, 'aal')), ['AAL']);
  assert.deepEqual(codes(filterFunds(funds, 'DHV')), ['DHV']);
  // Words may match in any order and in the code or the name.
  assert.deepEqual(codes(filterFunds(funds, 'portföy hisse')), ['DHV', 'PTO', 'BIY']);
  assert.deepEqual(codes(filterFunds(funds, 'hisse  pardus')), ['PTO']);
  assert.deepEqual(codes(filterFunds(funds, 'ak para')), ['AIS']);
  assert.deepEqual(codes(filterFunds(funds, 'deniz hisse')), ['DHV']);
  assert.deepEqual(codes(filterFunds(funds, 'deniz altın')), []);
  // Turkish letters: "değişken" finds BULLS' fund, published as "DEĞIŞKEN" with a dotless I.
  assert.deepEqual(codes(filterFunds(funds, 'değişken')), ['BAG']);
  assert.deepEqual(codes(filterFunds(funds, 'dijital oyun')), ['IJB']);
  assert.deepEqual(codes(filterFunds(funds, 'iş portföy dijital')), ['IJB']);
  // Filtering keeps the given order and does not change its input.
  const copy = [...funds];
  filterFunds(funds, 'para');
  assert.deepEqual(funds, copy);
  assert.deepEqual(codes(filterFunds(funds, 'para')), ['AIS', 'AAL', 'BPV']);
});

test('an empty or whitespace query matches every fund, and surrounding space is ignored', () => {
  for (const query of ['', ' ', '\t \n']) {
    assert.equal(filterFunds(FIXTURE.funds, query).length, FIXTURE.funds.length);
    assert.ok(!isActiveQuery(query));
  }
  assert.deepEqual(codes(filterFunds(FIXTURE.funds, '  deniz  ')), ['DHV']);
  assert.ok(isActiveQuery(' x '));
});

test('rows combine the horizon order and the query', () => {
  assert.deepEqual(
    fundRowsOf(FIXTURE, '1m', 'para').map((r) => `${r.code} ${r.returnText} ${r.horizonLabel}`),
    ['AIS 2.96% 1 mo', 'BPV 2.77% 1 mo', 'AAL 1.36% 1 mo'],
  );
  assert.deepEqual(fundRowsOf(FIXTURE, '1y', 'nothing like this'), []);
});

test('the count and empty-result texts', () => {
  assert.equal(fundCountText(3, 12), '3 of 12 funds');
  assert.equal(fundCountText(0, 1078), '0 of 1,078 funds');
  assert.equal(fundCountText(1, 1), '1 of 1 fund');
  assert.equal(noMatchText('  xyz '), 'No funds match \u201cxyz\u201d.');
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
