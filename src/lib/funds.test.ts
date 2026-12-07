import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { HttpStatusError, NetworkError, TimeoutError } from '../data/http.ts';
import { InvalidFundsDataError, parseFundsSnapshot, type Fund } from '../data/funds/schema.ts';
import {
  allTypesLabelOf,
  DEFAULT_HORIZON,
  filterFunds,
  foldForSearch,
  fundByCode,
  fundCountText,
  fundRowOf,
  fundRowsOf,
  FUNDS_HEADER,
  fundsListHeadOf,
  fundsReducer,
  fundsViewOf,
  hasActiveFilters,
  horizonTabsOf,
  initialFundsState,
  isActiveQuery,
  isFiltering,
  matchesFundFilters,
  matchesFundQuery,
  NO_FILTERS,
  noMatchText,
  pinnedFundRowsOf,
  resultsAnnouncementOf,
  RETURN_HORIZONS,
  riskOptionsOf,
  sortFundsBy,
  toggleRisk,
  umbrellaOptionsOf,
  withUmbrella,
  type FundFilters,
  type FundRow,
  type FundsAction,
  type FundsState,
  type ReturnHorizon,
} from './funds.ts';
import { pinnedRowsOf } from './pins.ts';
import { DEFAULT_SEPARATORS, setNumberSeparators } from './separators.ts';
import { OFFLINE_NOTICE, REFRESH_FAILED_NOTICE } from './load-state.ts';

function snapshot(fetchedAt?: string) {
  const raw = JSON.parse(readFileSync(new URL('../data/funds/fixtures/funds.trimmed.json', import.meta.url), 'utf8'));
  if (fetchedAt !== undefined) raw.fetchedAt = fetchedAt;
  return parseFundsSnapshot(raw);
}

const FIXTURE = snapshot();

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

function fund(code: string, oneYear: number | null, name = code): Fund {
  return {
    code,
    name,
    umbrella: null,
    risk: null,
    returns: { '1m': null, '3m': null, '6m': null, '1y': oneYear, ytd: null, '3y': null, '5y': null },
    size: null,
    latestPrice: null,
    priceHistory: [],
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

function withUmbrellaRisk(code: string, umbrella: string | null, risk: number | null): Fund {
  return { ...fund(code, 1), umbrella, risk };
}

test('no filters match every fund, including those with no umbrella or risk', () => {
  assert.ok(!hasActiveFilters(NO_FILTERS));
  for (const f of [...FIXTURE.funds, withUmbrellaRisk('X', null, null)]) assert.ok(matchesFundFilters(f, NO_FILTERS), f.code);
});

test('the umbrella filter matches only that umbrella; a fund without one passes only "All types"', () => {
  const para = { umbrella: 'Para Piyasası Şemsiye Fonu', risks: [] };
  assert.ok(hasActiveFilters(para));
  assert.deepEqual(codes(FIXTURE.funds.filter((f) => matchesFundFilters(f, para))), ['AAL', 'BPV']);
  const orphan = withUmbrellaRisk('X', null, 1);
  assert.ok(!matchesFundFilters(orphan, para));
  assert.ok(matchesFundFilters(orphan, { umbrella: null, risks: [1] }));
  // The published name is matched whole, not the chip's shortened label.
  assert.deepEqual(FIXTURE.funds.filter((f) => matchesFundFilters(f, { umbrella: 'Para Piyasası', risks: [] })), []);
});

test('the risk filter matches any selected class and hides funds with no published risk', () => {
  const matching = (risks: number[]) =>
    codes(sortFundsBy(FIXTURE.funds, '1y').filter((f) => matchesFundFilters(f, { umbrella: null, risks })));
  assert.deepEqual(matching([6]), ['PTO', 'IJB', 'AFO']);
  assert.deepEqual(matching([1, 7]), ['DHV', 'AIS', 'AAL', 'AHU', 'AES', 'BPV']);
  assert.deepEqual(matching([2, 3, 5]), []);
  // AJK and BIY have no published risk: shown with no class selected, hidden once one is.
  assert.ok(!matching([1, 2, 3, 4, 5, 6, 7]).includes('AJK'));
  assert.ok(!matching([1, 2, 3, 4, 5, 6, 7]).includes('BIY'));
  assert.equal(matching([]).length, 12);
  assert.ok(!matchesFundFilters(withUmbrellaRisk('X', 'Karma Şemsiye Fonu', null), { umbrella: 'Karma Şemsiye Fonu', risks: [6] }));
});

test('toggling risks keeps them lowest first and does not change the input', () => {
  const one = toggleRisk(NO_FILTERS, 6);
  const two = toggleRisk(one, 2);
  assert.deepEqual(two.risks, [2, 6]);
  assert.deepEqual(toggleRisk(two, 6).risks, [2]);
  assert.deepEqual(toggleRisk(toggleRisk(two, 6), 2), NO_FILTERS);
  assert.deepEqual(NO_FILTERS, { umbrella: null, risks: [] });
  assert.deepEqual(one.risks, [6]);
  assert.deepEqual(withUmbrella(two, 'Karma Şemsiye Fonu'), { umbrella: 'Karma Şemsiye Fonu', risks: [2, 6] });
  assert.deepEqual(withUmbrella(withUmbrella(two, 'Karma Şemsiye Fonu'), null), two);
});

test('the umbrella options come from the snapshot, most funds first, ties by name', () => {
  const options = umbrellaOptionsOf(FIXTURE);
  assert.deepEqual(
    options.map((o) => `${o.label} ${o.count}`),
    [
      'Hisse Senedi 2',
      'Para Piyasası 2',
      'Serbest 2',
      'Borçlanma Araçları 1',
      'Değişken 1',
      'Fon Sepeti 1',
      'Karma 1',
      'Katılım 1',
      'Kıymetli Madenler 1',
    ],
  );
  assert.deepEqual(options[1], {
    umbrella: 'Para Piyasası Şemsiye Fonu',
    label: 'Para Piyasası',
    accessibilityLabel: 'Fund type: Para Piyasası Şemsiye Fonu, 2 funds',
    count: 2,
  });
  assert.equal(options.at(-1)?.accessibilityLabel, 'Fund type: Kıymetli Madenler Şemsiye Fonu, 1 fund');
  assert.equal(allTypesLabelOf(FIXTURE), 'Fund type: All types, 12 funds');
});

test('an umbrella without the suffix keeps its whole name, and funds without one get no option', () => {
  const funds = [
    withUmbrellaRisk('A', 'Yeni Tür', 1),
    withUmbrellaRisk('B', 'Yeni Tür', 2),
    withUmbrellaRisk('C', 'Şemsiye Fonu', 3),
    withUmbrellaRisk('D', ' Şemsiye Fonu', 3),
    withUmbrellaRisk('E', null, 3),
    withUmbrellaRisk('F', 'Altın Şemsiye Fonu', 3),
  ];
  const options = umbrellaOptionsOf({ fetchedAt: FIXTURE.fetchedAt, funds, skipped: 0 });
  assert.deepEqual(
    options.map((o) => [o.label, o.umbrella, o.accessibilityLabel]),
    [
      ['Yeni Tür', 'Yeni Tür', 'Fund type: Yeni Tür, 2 funds'],
      [' Şemsiye Fonu', ' Şemsiye Fonu', 'Fund type:  Şemsiye Fonu, 1 fund'],
      ['Altın', 'Altın Şemsiye Fonu', 'Fund type: Altın Şemsiye Fonu, 1 fund'],
      ['Şemsiye Fonu', 'Şemsiye Fonu', 'Fund type: Şemsiye Fonu, 1 fund'],
    ],
  );
  assert.equal(options.reduce((sum, o) => sum + o.count, 0), 5);
});

test('the risk options are 1 to 7 with the selected ones marked', () => {
  const options = riskOptionsOf({ umbrella: null, risks: [2, 6] });
  assert.deepEqual(options.map((o) => o.label), ['1', '2', '3', '4', '5', '6', '7']);
  assert.deepEqual(options.filter((o) => o.selected).map((o) => o.risk), [2, 6]);
  assert.equal(options[2]?.accessibilityLabel, 'Risk class 3');
  assert.ok(riskOptionsOf(NO_FILTERS).every((o) => !o.selected));
});

test('rows combine the filters, the query and the horizon, keeping the horizon order', () => {
  const equity = { umbrella: 'Hisse Senedi Şemsiye Fonu', risks: [6] };
  assert.deepEqual(codesOf(fundRowsOf(FIXTURE, '1y', 'pto', equity)), ['PTO']);
  assert.deepEqual(codesOf(fundRowsOf(FIXTURE, '1y', '', { umbrella: 'Hisse Senedi Şemsiye Fonu', risks: [] })), ['PTO', 'BIY']);
  assert.deepEqual(codesOf(fundRowsOf(FIXTURE, '1y', '', equity)), ['PTO']);
  assert.deepEqual(codesOf(fundRowsOf(FIXTURE, '1y', 'deniz', equity)), []);
  // Changing the horizon keeps the filters and re-sorts what they let through.
  const low = { umbrella: null, risks: [1] };
  assert.deepEqual(codesOf(fundRowsOf(FIXTURE, '1y', '', low)), ['AIS', 'AAL', 'AHU', 'BPV']);
  assert.deepEqual(codesOf(fundRowsOf(FIXTURE, '1m', '', low)), ['AIS', 'BPV', 'AAL', 'AHU']);
  assert.deepEqual(
    fundRowsOf(FIXTURE, '1m', 'para', low).map((r) => `${r.code} ${r.returnText} ${r.horizonLabel}`),
    ['AIS 2.96% 1 mo', 'BPV 2.77% 1 mo', 'AAL 1.36% 1 mo'],
  );
  assert.deepEqual(codesOf(fundRowsOf(FIXTURE, '1y', 'para', { umbrella: 'Katılım Şemsiye Fonu', risks: [] })), ['AIS']);
  // With no filters, the rows are exactly the unfiltered ones.
  assert.deepEqual(fundRowsOf(FIXTURE, '3m', 'portföy', NO_FILTERS), fundRowsOf(FIXTURE, '3m', 'portföy'));
});

function codesOf(rows: readonly { code: string }[]): string[] {
  return rows.map((r) => r.code);
}

test('the empty-result text names the filters, and anything filtering shows the count', () => {
  const some = { umbrella: null, risks: [3] };
  assert.equal(noMatchText('xyz', NO_FILTERS), 'No funds match “xyz”.');
  assert.equal(noMatchText('', some), 'No funds match these filters.');
  assert.equal(noMatchText('  ', some), 'No funds match these filters.');
  assert.equal(noMatchText(' xyz ', some), 'No funds match “xyz” with these filters.');
  assert.ok(!isFiltering(' ', NO_FILTERS));
  assert.ok(isFiltering('x', NO_FILTERS));
  assert.ok(isFiltering('', some));
  assert.ok(isFiltering('', { umbrella: 'Karma Şemsiye Fonu', risks: [] }));
});

test('counts and return texts use the separators set for the device', () => {
  // 1,078 funds: the fixture's twelve repeated under new codes.
  const many = {
    ...FIXTURE,
    funds: Array.from({ length: 1078 }, (_, i) => ({ ...(FIXTURE.funds[i % FIXTURE.funds.length] as Fund), code: `Z${i}` })),
  };
  assert.equal(fundCountText(3, 1078, TR), '3 of 1.078 funds');
  assert.equal(fundCountText(1078, 1078, TR), '1.078 of 1.078 funds');
  assert.equal(fundCountText(0, 12, TR), '0 of 12 funds');
  assert.equal(fundCountText(1, 1, TR), '1 of 1 fund');
  withSeparators(TR, () => {
    assert.equal(fundCountText(3, 1078), '3 of 1.078 funds');
    assert.equal(allTypesLabelOf(many), 'Fund type: All types, 1.078 funds');
    for (const option of umbrellaOptionsOf(many)) {
      assert.match(option.accessibilityLabel, /, [\d.]+ funds?$/);
    }
    const [top] = fundRowsOf(FIXTURE);
    assert.ok(top !== undefined);
    assert.match(top.returnText, /^-?[\d.]+,\d\d%$/);
    assert.ok(top.accessibilityLabel.includes(top.returnText));
  });
  assert.equal(fundCountText(3, 1078), '3 of 1,078 funds');
  assert.equal(allTypesLabelOf(many), 'Fund type: All types, 1,078 funds');
});

// The list's head and the spoken result

test('the list shows the count while filtering, the Pinned section with pins, else the Funds heading', () => {
  assert.equal(FUNDS_HEADER, 'Funds');
  assert.equal(fundsListHeadOf(false, 12, 0), 'heading');
  assert.equal(fundsListHeadOf(false, 12, 2), 'pinned');
  assert.equal(fundsListHeadOf(true, 3, 0), 'count');
  assert.equal(fundsListHeadOf(true, 3, 2), 'count');
  // Nothing matches: the no-match text replaces the list, so nothing sits above it.
  assert.equal(fundsListHeadOf(true, 0, 0), 'none');
  assert.equal(fundsListHeadOf(true, 0, 2), 'none');
});

test('the announcement is the count line or the no-match text while filtering', () => {
  const risk3 = toggleRisk(NO_FILTERS, 3);
  assert.equal(resultsAnnouncementOf(12, 1078, 'deniz', NO_FILTERS, DEFAULT_SEPARATORS), '12 of 1,078 funds');
  assert.equal(resultsAnnouncementOf(1, 1078, '', risk3, DEFAULT_SEPARATORS), '1 of 1,078 funds');
  assert.equal(resultsAnnouncementOf(0, 1078, 'xyz', NO_FILTERS, DEFAULT_SEPARATORS), noMatchText('xyz'));
  assert.equal(resultsAnnouncementOf(0, 1078, '', risk3, DEFAULT_SEPARATORS), 'No funds match these filters.');
  assert.equal(
    resultsAnnouncementOf(0, 1078, ' xyz ', risk3, DEFAULT_SEPARATORS),
    'No funds match \u201cxyz\u201d with these filters.',
  );
});

test('the announcement matches what the list shows', () => {
  for (const [query, filters] of [
    ['deniz', NO_FILTERS],
    ['', withUmbrella(NO_FILTERS, 'Para Piyasası Şemsiye Fonu')],
    ['nothing-matches', NO_FILTERS],
  ] as const) {
    const rows = fundRowsOf(FIXTURE, DEFAULT_HORIZON, query, filters);
    const spoken = resultsAnnouncementOf(rows.length, FIXTURE.funds.length, query, filters);
    assert.equal(spoken, rows.length > 0 ? fundCountText(rows.length, FIXTURE.funds.length) : noMatchText(query, filters));
  }
});

test('with nothing narrowing the list, the announcement is the whole list\'s size', () => {
  assert.equal(resultsAnnouncementOf(1078, 1078, '', NO_FILTERS, DEFAULT_SEPARATORS), '1,078 funds');
  assert.equal(resultsAnnouncementOf(1078, 1078, '   ', NO_FILTERS, DEFAULT_SEPARATORS), '1,078 funds');
  assert.equal(resultsAnnouncementOf(1, 1, '', NO_FILTERS, DEFAULT_SEPARATORS), '1 fund');
  assert.equal(resultsAnnouncementOf(1078, 1078, '', NO_FILTERS, { decimal: ',', grouping: '.' }), '1.078 funds');
});

// The per-snapshot index: the same rows as filtering and sorting every time, built once

/** What `fundRowsOf` did before the index: filter, sort, search and build every row on each call. */
function unindexedRows(snapshot: { funds: readonly Fund[] }, horizon: ReturnHorizon, query: string, filters: FundFilters): FundRow[] {
  const filtered = hasActiveFilters(filters) ? snapshot.funds.filter((f) => matchesFundFilters(f, filters)) : snapshot.funds;
  return filterFunds(sortFundsBy(filtered, horizon), query).map((f) => fundRowOf(f, horizon));
}

/**
 * The fixture, plus funds that tie on every horizon (equal returns, missing returns, 0 and -0),
 * Turkish names in both I's, a fund with no umbrella and one with no published risk, in an order
 * that is neither by code nor by return.
 */
function richSnapshot() {
  const extra: Fund[] = [
    { ...fund('ZZ1', 39.1071, 'İSTANBUL PORTFÖY DEĞİŞKEN FON'), umbrella: 'Değişken Şemsiye Fonu', risk: 4 },
    { ...fund('AA0', 39.1071, 'ışık portföy para piyasası'), umbrella: 'Para Piyasası Şemsiye Fonu', risk: 1 },
    { ...fund('MID', 0, 'IŞIK HİSSE'), umbrella: 'Hisse Senedi Şemsiye Fonu', risk: 6 },
    { ...fund('NEG', -0, 'DENİZ ALTIN'), umbrella: null, risk: 7 },
    { ...fund('NUL', null, 'NO RETURNS'), umbrella: 'Karma Şemsiye Fonu', risk: null },
  ];
  return { ...FIXTURE, funds: [extra[0], ...FIXTURE.funds.slice(0, 6), extra[1], extra[2], ...FIXTURE.funds.slice(6), extra[3], extra[4]] as Fund[] };
}

const QUERIES = ['', ' ', '\t\n', 'para', 'PARA', 'portföy', 'portfoy hisse', 'deniz hisse', 'istanbul', 'ISIK', 'ışık', 'değişken', 'aal', 'a', 'zz', '  pardus   hisse ', 'no such fund'];

function filterCases(snapshot: Parameters<typeof umbrellaOptionsOf>[0]): FundFilters[] {
  const umbrellas = [null, ...umbrellaOptionsOf(snapshot).map((o) => o.umbrella), 'Not An Umbrella'];
  const riskSets = [[], [1], [6], [1, 7], [2, 3, 5], [1, 2, 3, 4, 5, 6, 7]];
  return umbrellas.flatMap((umbrella) => riskSets.map((risks) => ({ umbrella, risks })));
}

test('the indexed rows are exactly the unindexed ones for every horizon, query and filter', () => {
  for (const snapshot of [FIXTURE, richSnapshot()]) {
    const filters = filterCases(snapshot);
    let compared = 0;
    for (const { key } of RETURN_HORIZONS) {
      for (const query of QUERIES) {
        for (const f of filters) {
          assert.deepEqual(fundRowsOf(snapshot, key, query, f), unindexedRows(snapshot, key, query, f), `${key} "${query}" ${JSON.stringify(f)}`);
          compared++;
        }
      }
    }
    assert.equal(compared, RETURN_HORIZONS.length * QUERIES.length * filters.length);
  }
});

test('ties on every horizon keep the code order, as sorting did', () => {
  const rich = richSnapshot();
  const order = (horizon: ReturnHorizon) => fundRowsOf(rich, horizon).map((r) => r.code);
  for (const { key } of RETURN_HORIZONS) assert.deepEqual(order(key), codes(sortFundsBy(rich.funds, key)), key);
  // AA0 and AAL share a 1-year return (39.1071), MID (0) and NEG (-0) tie too: each pair by code.
  const oneYear = order('1y');
  assert.ok(oneYear.indexOf('AA0') + 1 === oneYear.indexOf('AAL'));
  assert.ok(oneYear.indexOf('AES') < oneYear.indexOf('MID') && oneYear.indexOf('MID') < oneYear.indexOf('NEG'));
});

test('with nothing narrowing the list, the rows are the same array every time', () => {
  const rich = richSnapshot();
  const rows = fundRowsOf(rich, '1y');
  assert.strictEqual(fundRowsOf(rich, '1y'), rows);
  assert.strictEqual(fundRowsOf(rich, '1y', ''), rows);
  assert.strictEqual(fundRowsOf(rich, '1y', '   ', NO_FILTERS), rows);
  assert.strictEqual(fundRowsOf(rich, '1y', '', { umbrella: null, risks: [] }), rows);
  assert.strictEqual(fundRowsOf(rich), rows);
  assert.notStrictEqual(fundRowsOf(rich, '3m'), rows);
  assert.strictEqual(fundRowsOf(rich, '3m'), fundRowsOf(rich, '3m'));
});

test('a narrowed list keeps the same row objects, in the same order', () => {
  const rich = richSnapshot();
  for (const { key } of RETURN_HORIZONS) {
    const all = fundRowsOf(rich, key);
    const byCode = new Map(all.map((row) => [row.code, row]));
    for (const query of QUERIES) {
      for (const f of filterCases(rich)) {
        const narrowed = fundRowsOf(rich, key, query, f);
        for (const row of narrowed) assert.strictEqual(row, byCode.get(row.code), `${key} ${query} ${row.code}`);
        const positions = narrowed.map((row) => all.indexOf(row));
        assert.deepEqual(positions, [...positions].sort((a, b) => a - b));
      }
    }
  }
  // Typing a query and clearing it again gives back the very same list.
  const before = fundRowsOf(rich, '1y');
  fundRowsOf(rich, '1y', 'para');
  assert.strictEqual(fundRowsOf(rich, '1y', ''), before);
});

test('rows built for one set of separators are never reused for another', () => {
  const rich = richSnapshot();
  const plain = fundRowsOf(rich, '1y');
  const plainOptions = umbrellaOptionsOf(rich);
  const plainLabel = allTypesLabelOf(rich);
  withSeparators(TR, () => {
    const turkish = fundRowsOf(rich, '1y');
    assert.notStrictEqual(turkish, plain);
    assert.strictEqual(fundRowsOf(rich, '1y'), turkish);
    assert.deepEqual(turkish, unindexedRows(rich, '1y', '', NO_FILTERS));
    assert.equal(turkish.find((r) => r.code === 'DHV')?.returnText, '104,41%');
    assert.deepEqual(fundRowsOf(rich, '1m', 'para', { umbrella: null, risks: [1] }), unindexedRows(rich, '1m', 'para', { umbrella: null, risks: [1] }));
    const options = umbrellaOptionsOf(rich);
    assert.notStrictEqual(options, plainOptions);
    assert.deepEqual(options.map((o) => o.umbrella), plainOptions.map((o) => o.umbrella));
  });
  assert.strictEqual(fundRowsOf(rich, '1y'), plain);
  assert.equal(plain.find((r) => r.code === 'DHV')?.returnText, '104.41%');
  assert.strictEqual(umbrellaOptionsOf(rich), plainOptions);
  assert.equal(allTypesLabelOf(rich), plainLabel);
});

test('the umbrella options and the All types label are built once per snapshot', () => {
  const rich = richSnapshot();
  assert.strictEqual(umbrellaOptionsOf(rich), umbrellaOptionsOf(rich));
  assert.equal(allTypesLabelOf(rich), 'Fund type: All types, 17 funds');
  // Another snapshot object is indexed on its own.
  const other = { ...rich, funds: rich.funds.slice(0, 3) };
  assert.notStrictEqual(umbrellaOptionsOf(other), umbrellaOptionsOf(rich));
  assert.equal(allTypesLabelOf(other), 'Fund type: All types, 3 funds');
});

test('a snapshot whose funds list is replaced is indexed again', () => {
  const snapshot = richSnapshot();
  const before = fundRowsOf(snapshot, '1y');
  const options = umbrellaOptionsOf(snapshot);
  snapshot.funds = snapshot.funds.filter((f) => f.code !== 'DHV');
  const after = fundRowsOf(snapshot, '1y');
  assert.notStrictEqual(after, before);
  assert.ok(!after.some((row) => row.code === 'DHV'));
  assert.deepEqual(after, unindexedRows(snapshot, '1y', '', NO_FILTERS));
  assert.notStrictEqual(umbrellaOptionsOf(snapshot), options);
  assert.equal(allTypesLabelOf(snapshot), 'Fund type: All types, 16 funds');
  assert.equal(fundByCode(snapshot, 'DHV'), null);
});

test('fundByCode finds what funds.find finds, the first fund with that exact code', () => {
  const rich = richSnapshot();
  for (const f of rich.funds) assert.strictEqual(fundByCode(rich, f.code), rich.funds.find((g) => g.code === f.code));
  for (const code of ['', 'aal', 'XXX', ' AAL']) assert.equal(fundByCode(rich, code), null, code);
  const first = fund('DUP', 1, 'FIRST');
  const twice = { ...FIXTURE, funds: [first, fund('DUP', 2, 'SECOND')] };
  assert.strictEqual(fundByCode(twice, 'DUP'), first);
});

test('the pinned rows are the list\'s own rows, as pinnedRowsOf orders them', () => {
  const rich = richSnapshot();
  const pins = ['NEG', 'AAL', 'GONE', 'DHV', 'AAL', 'MID'];
  for (const { key } of RETURN_HORIZONS) {
    const rows = pinnedFundRowsOf(rich, pins, key);
    const expected = pinnedRowsOf(rich, pins, key).flatMap((pinned) => (pinned.kind === 'fund' ? [pinned.row] : []));
    assert.deepEqual(rows, expected, key);
    const list = fundRowsOf(rich, key);
    for (const row of rows) assert.ok(list.includes(row), `${key} ${row.code}`);
  }
  assert.deepEqual(pinnedFundRowsOf(rich, [], '1y'), []);
  assert.deepEqual(pinnedFundRowsOf(rich, ['GONE'], '1y'), []);
});

test('a late cache-read with the same fetchedAt keeps the shown snapshot, while a fresh 200 refresh updates it', () => {
  const same = snapshot(FIXTURE.fetchedAt);
  assert.notStrictEqual(same, FIXTURE);
  const cacheAfterFetch = run({ type: 'refresh-succeeded', snapshot: FIXTURE }, { type: 'cache-read', cached: { snapshot: same, savedAt: 'x' } });
  assert.strictEqual(cacheAfterFetch.snapshot, FIXTURE);
  // So the list built for it is kept too.
  assert.strictEqual(fundRowsOf(cacheAfterFetch.snapshot as typeof FIXTURE), fundRowsOf(FIXTURE));
  const refreshed = run({ type: 'cache-read', cached }, { type: 'refresh-started' }, { type: 'refresh-succeeded', snapshot: same });
  assert.strictEqual(refreshed.snapshot, same);
  const newer = snapshot('2026-12-04T07:15:32Z');
  assert.strictEqual(fundsReducer(refreshed, { type: 'refresh-succeeded', snapshot: newer }).snapshot, newer);
});

test('a not-modified refresh keeps the shown snapshot and clears the error', () => {
  const failed = run({ type: 'cache-read', cached }, { type: 'refresh-started' }, { type: 'refresh-failed', error: new NetworkError('offline') });
  const kept = fundsReducer(fundsReducer(failed, { type: 'refresh-started' }), { type: 'refresh-not-modified' });
  assert.strictEqual(kept.snapshot, FIXTURE);
  assert.deepEqual(fundsViewOf(kept), { kind: 'list', snapshot: FIXTURE, notice: null });
  const idle = run({ type: 'cache-read', cached });
  assert.strictEqual(fundsReducer(idle, { type: 'refresh-not-modified' }), idle);
});
