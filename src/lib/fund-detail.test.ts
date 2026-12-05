import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { parseFundsSnapshot, type Fund, type FundsSnapshot } from '../data/funds/schema.ts';
import {
  findFund,
  formatFundSize,
  formatLatestPrice,
  formatPublishedNumber,
  fundDetailGroups,
  fundDetailHeader,
  fundDetailRows,
  fundDetailTitle,
} from './fund-detail.ts';
import { DEFAULT_SEPARATORS, setNumberSeparators } from './separators.ts';

/** `,` for decimals and `.` for grouping, as a device set to a Turkish region writes numbers. */
const TR = { decimal: ',', grouping: '.' };

function fixture(): FundsSnapshot {
  const url = new URL('../data/funds/fixtures/funds.trimmed.json', import.meta.url);
  return parseFundsSnapshot(JSON.parse(readFileSync(url, 'utf8')));
}

const FIXTURE = fixture();

function fundOf(code: string): Fund {
  const fund = findFund(FIXTURE, code);
  if (fund === null) throw new Error(`The fixture has no fund ${code}`);
  return fund;
}

function bare(overrides: Partial<Fund> = {}): Fund {
  return {
    code: 'ZZZ',
    name: 'ZZZ FONU',
    umbrella: null,
    risk: null,
    returns: { '1m': null, '3m': null, '6m': null, '1y': null, ytd: null, '3y': null, '5y': null },
    size: null,
    latestPrice: null,
    priceHistory: [],
    ...overrides,
  };
}

// findFund

test('findFund finds every fixture fund by its code', () => {
  for (const fund of FIXTURE.funds) assert.equal(findFund(FIXTURE, fund.code), fund);
});

test('findFund returns null for an unknown, differently cased or empty code', () => {
  assert.equal(findFund(FIXTURE, 'NOPE'), null);
  assert.equal(findFund(FIXTURE, 'aal'), null);
  assert.equal(findFund(FIXTURE, ''), null);
  assert.equal(findFund(FIXTURE, 'toString'), null);
});

test('findFund returns null once a refresh drops the fund', () => {
  const refreshed: FundsSnapshot = { ...FIXTURE, funds: FIXTURE.funds.filter((fund) => fund.code !== 'AAL') };
  assert.equal(findFund(refreshed, 'AAL'), null);
});

// title and header

test('the title is the fund code and the header has the name, umbrella and risk as published', () => {
  const aal = fundOf('AAL');
  assert.equal(fundDetailTitle(aal), 'AAL');
  assert.deepEqual(fundDetailHeader(aal), {
    name: 'ATA PORTFÖY PARA PİYASASI (TL) FONU',
    umbrella: 'Para Piyasası Şemsiye Fonu',
    risk: 'Risk 1',
    accessibilityLabel: 'ATA PORTFÖY PARA PİYASASI (TL) FONU. Para Piyasası Şemsiye Fonu. Risk 1.',
  });
});

test('a missing risk or umbrella shows — and is spoken as not published', () => {
  const header = fundDetailHeader(fundOf('AJK'));
  assert.equal(header.risk, '—');
  assert.match(header.accessibilityLabel, /\. Risk not published\.$/);
  const none = fundDetailHeader(bare());
  assert.deepEqual(
    [none.umbrella, none.risk, none.accessibilityLabel],
    ['—', '—', 'ZZZ FONU. Fund type not published. Risk not published.'],
  );
});

// rows

test('rows are the seven returns in the picker order, then size and latest price', () => {
  const rows = fundDetailRows(fundOf('AAL'));
  assert.deepEqual(
    rows.map((row) => [row.key, row.label, row.value, row.accessibilityLabel]),
    [
      ['return-1m', '1 mo return', '1.36%', '1-month return: 1.36%'],
      ['return-3m', '3 mo return', '7.60%', '3-month return: 7.60%'],
      ['return-6m', '6 mo return', '15.31%', '6-month return: 15.31%'],
      ['return-ytd', 'YTD return', '34.79%', 'Year-to-date return: 34.79%'],
      ['return-1y', '1 yr return', '39.11%', '1-year return: 39.11%'],
      ['return-3y', '3 yr return', '242.20%', '3-year return: 242.20%'],
      ['return-5y', '5 yr return', '414.96%', '5-year return: 414.96%'],
      ['size', 'Fund size', '1,097,694,261.28 TRY', 'Fund size: 1,097,694,261.28 TRY'],
      ['latest-price', 'Latest price', '3.803447 on 2026-12-03', 'Latest price: 3.803447 on 2026-12-03'],
    ],
  );
});

test('missing values show — and are spoken as not available', () => {
  const rows = fundDetailRows(bare());
  assert.equal(rows.length, 9);
  for (const row of rows) {
    assert.equal(row.value, '—', row.key);
    assert.match(row.accessibilityLabel, /: not available$/, row.key);
  }
  const bpv = Object.fromEntries(fundDetailRows(fundOf('BPV')).map((row) => [row.key, row.value]));
  assert.equal(bpv['return-1m'], '2.77%');
  assert.equal(bpv['return-1y'], '—');
  assert.equal(bpv['return-5y'], '—');
});

test('a zero or negative return is shown, not treated as missing', () => {
  const aes = Object.fromEntries(fundDetailRows(fundOf('AES')).map((row) => [row.key, row.value]));
  assert.equal(aes['return-1y'], '0.00%');
  const afo = Object.fromEntries(fundDetailRows(fundOf('AFO')).map((row) => [row.key, row.value]));
  assert.equal(afo['return-1m'], '-4.07%');
});

test('a fund whose last price is not published shows — for the latest price', () => {
  // AES's last entry of `prices` is null in the fixture.
  assert.equal(formatLatestPrice(fundOf('AES')), '—');
  const row = fundDetailRows(fundOf('AES')).find((r) => r.key === 'latest-price');
  assert.equal(row?.accessibilityLabel, 'Latest price: not available');
});

test('every fixture fund has a row for every value, and none throws', () => {
  for (const fund of FIXTURE.funds) {
    const rows = fundDetailRows(fund);
    assert.equal(rows.length, 9, fund.code);
    for (const row of rows) {
      const spoken = row.value === '—' ? 'not available' : row.value;
      assert.ok(row.accessibilityLabel.endsWith(`: ${spoken}`), `${fund.code} ${row.key}`);
    }
  }
});

// formatting

test('formatPublishedNumber keeps every published digit and groups thousands', () => {
  assert.equal(formatPublishedNumber(1097694261.28), '1,097,694,261.28');
  assert.equal(formatPublishedNumber(16023622094.86), '16,023,622,094.86');
  assert.equal(formatPublishedNumber(3.807574), '3.807574');
  assert.equal(formatPublishedNumber(1.1821), '1.1821');
  assert.equal(formatPublishedNumber(0.11831), '0.11831');
  assert.equal(formatPublishedNumber(1000), '1,000');
  assert.equal(formatPublishedNumber(999), '999');
  assert.equal(formatPublishedNumber(0), '0');
  assert.equal(formatPublishedNumber(-1234567.5), '-1,234,567.5');
  assert.equal(formatPublishedNumber(1e-7), '1e-7');
  for (const missing of [null, undefined, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(formatPublishedNumber(missing), '—');
  }
});

test('formatPublishedNumber with `,` for decimals and `.` for grouping keeps every published digit', () => {
  assert.equal(formatPublishedNumber(1097694261.28, TR), '1.097.694.261,28');
  assert.equal(formatPublishedNumber(3.803447, TR), '3,803447');
  assert.equal(formatPublishedNumber(0.11831, TR), '0,11831');
  assert.equal(formatPublishedNumber(1000, TR), '1.000');
  assert.equal(formatPublishedNumber(999, TR), '999');
  assert.equal(formatPublishedNumber(0, TR), '0');
  assert.equal(formatPublishedNumber(-1234567.5, TR), '-1.234.567,5');
  assert.equal(formatPublishedNumber(1234.123456789012, TR), '1.234,123456789012');
  assert.equal(formatPublishedNumber(1e-7, TR), '1e-7');
  assert.equal(formatPublishedNumber(1.5e-7, TR), '1,5e-7');
  assert.equal(formatPublishedNumber(1.2345e21, TR), '1,2345e+21');
  for (const missing of [null, undefined, Number.NaN, Number.NEGATIVE_INFINITY]) {
    assert.equal(formatPublishedNumber(missing, TR), '—');
  }
});

test('formatFundSize and formatLatestPrice with `,` for decimals and `.` for grouping', () => {
  assert.equal(formatFundSize(1097694261.28, TR), '1.097.694.261,28 TRY');
  assert.equal(formatFundSize(null, TR), '—');
  assert.equal(formatLatestPrice(bare({ latestPrice: { price: 1234.5, date: '2026-12-03' } }), TR), '1.234,5 on 2026-12-03');
  assert.equal(formatLatestPrice(bare(), TR), '—');
});

test('the detail rows use the separators set for the device', () => {
  const aal = fundOf('AAL');
  setNumberSeparators(TR);
  try {
    const rows = fundDetailRows(aal);
    const value = (key: string) => rows.find((row) => row.key === key)?.value;
    assert.equal(value('size'), '1.097.694.261,28 TRY');
    assert.equal(value('latest-price'), `3,803447 on ${aal.latestPrice?.date}`);
    assert.equal(value('return-1y'), '39,11%');
    assert.equal(rows.find((row) => row.key === 'return-1y')?.accessibilityLabel, '1-year return: 39,11%');
  } finally {
    setNumberSeparators(DEFAULT_SEPARATORS);
  }
  assert.equal(fundDetailRows(aal).find((row) => row.key === 'size')?.value, '1,097,694,261.28 TRY');
});

test('formatFundSize and formatLatestPrice', () => {
  assert.equal(formatFundSize(3743890.25), '3,743,890.25 TRY');
  assert.equal(formatFundSize(null), '—');
  assert.equal(formatLatestPrice(bare({ latestPrice: { price: 1234.5, date: '2026-12-03' } })), '1,234.5 on 2026-12-03');
  assert.equal(formatLatestPrice(bare()), '—');
});

test('fundDetailGroups puts the seven returns under "Returns" and the size and price under "Details"', () => {
  for (const fund of [...FIXTURE.funds, bare()]) {
    const groups = fundDetailGroups(fund);
    assert.deepEqual(
      groups.map((group) => [group.key, group.heading]),
      [
        ['returns', 'Returns'],
        ['details', 'Details'],
      ],
    );
    assert.deepEqual(
      groups[0]?.rows.map((row) => row.key),
      ['return-1m', 'return-3m', 'return-6m', 'return-ytd', 'return-1y', 'return-3y', 'return-5y'],
    );
    assert.deepEqual(groups[1]?.rows.map((row) => row.key), ['size', 'latest-price']);
    assert.deepEqual(groups.flatMap((group) => group.rows), fundDetailRows(fund), fund.code);
  }
});
