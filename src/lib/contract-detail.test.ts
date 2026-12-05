import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { parseMarketSnapshot, type Contract, type MarketSnapshot } from '../data/market/schema.ts';
import { contractDetailGroups, contractDetailRows, contractDetailTitle, findContract } from './contract-detail.ts';

function fixture(): MarketSnapshot {
  const url = new URL('../data/market/fixtures/market.v4.json', import.meta.url);
  return parseMarketSnapshot(JSON.parse(readFileSync(url, 'utf8')));
}

function rowMap(rows: ReturnType<typeof contractDetailRows>): Record<string, string> {
  return Object.fromEntries(rows.map((row) => [row.key, row.value]));
}

test('findContract finds a contract in each market', () => {
  const snapshot = fixture();
  for (const [key, symbol] of [
    ['USDTRY', 'USDTRYZ2026'],
    ['EURTRY', 'EURTRYZ2027'],
    ['XAUTRY', 'XAUTRYJ2027'],
  ] as const) {
    const match = findContract(snapshot, key, symbol);
    assert.ok(match !== null, `${key}/${symbol}`);
    assert.equal(match.market.key, key);
    assert.equal(match.contract.symbol, symbol);
  }
});

test('findContract returns null for an unknown market', () => {
  const snapshot = fixture();
  assert.equal(findContract(snapshot, 'GBPTRY', 'USDTRYZ2026'), null);
  assert.equal(findContract(snapshot, 'toString', 'USDTRYZ2026'), null);
  assert.equal(findContract(snapshot, '__proto__', 'USDTRYZ2026'), null);
});

test('findContract returns null for an unknown symbol or one listed under another market', () => {
  const snapshot = fixture();
  assert.equal(findContract(snapshot, 'USDTRY', 'DOES-NOT-EXIST'), null);
  assert.equal(findContract(snapshot, 'USDTRY', 'EURTRYZ2026'), null);
});

test('findContract returns null once a refresh drops the contract', () => {
  const snapshot = fixture();
  const usd = snapshot.markets.USDTRY;
  const refreshed: MarketSnapshot = {
    ...snapshot,
    markets: { ...snapshot.markets, USDTRY: { ...usd, contracts: usd.contracts.slice(1) } },
  };
  assert.ok(findContract(snapshot, 'USDTRY', 'USDTRYZ2026') !== null);
  assert.equal(findContract(refreshed, 'USDTRY', 'USDTRYZ2026'), null);
});

test('contractDetailTitle names the contract and the pair', () => {
  const match = findContract(fixture(), 'USDTRY', 'USDTRYZ2026');
  assert.ok(match !== null);
  assert.equal(contractDetailTitle(match.contract, match.market), 'Dec 2026 · USD/TRY');
});

test('contractDetailRows shows every published value in order', () => {
  const match = findContract(fixture(), 'USDTRY', 'USDTRYZ2026');
  assert.ok(match !== null);
  const rows = contractDetailRows(match.contract, match.market);

  assert.deepEqual(
    rows.map((row) => row.label),
    [
      'Last price',
      'Change',
      'Bid',
      'Ask',
      'Premium',
      'Annualized premium',
      'Daily yield',
      'Monthly yield',
      'Annual yield',
      'Maturity date',
      'Days to maturity',
      'Status',
      'Updated at',
      'Source',
    ],
  );
  assert.deepEqual(rowMap(rows), {
    last: '52.1200',
    change: '-0.07%',
    bid: '52.1190',
    ask: '52.1290',
    premium: '2.52%',
    'annualized-premium': '30.71%',
    'daily-yield': '0.083%',
    'monthly-yield': '2.52%',
    'annual-yield': '35.44%',
    'maturity-date': '2026-12-31',
    'days-to-maturity': '30 days',
    status: 'available',
    'updated-at': '2026-12-01 18:09 (UTC+03:00)',
    source: 'TradingView via borsapy',
  });
  const bid = rows.find((row) => row.key === 'bid');
  assert.equal(bid?.accessibilityLabel, 'Bid: 52.1190');
});

test('contractDetailRows shows "—" for missing values and says "not available"', () => {
  const match = findContract(fixture(), 'USDTRY', 'USDTRYZ2026');
  assert.ok(match !== null);
  const contract: Contract = {
    ...match.contract,
    last: null,
    bid: null,
    ask: null,
    changePercent: null,
    premiumPercent: null,
    annualizedPremiumPercent: null,
    dailyYieldPercent: null,
    monthlyYieldPercent: null,
    annualizedYieldPercent: null,
    updatedAt: null,
    source: null,
  };
  const rows = contractDetailRows(contract, match.market);
  const missing = rows.filter((row) => !['maturity-date', 'days-to-maturity', 'status'].includes(row.key));
  assert.equal(missing.length, 11);
  for (const row of missing) {
    assert.equal(row.value, '—', row.key);
    assert.equal(row.accessibilityLabel, `${row.label}: not available`);
    assert.doesNotMatch(row.value, /0/);
  }
});

test('contractDetailRows formats prices with each market\'s price digits', () => {
  const snapshot = fixture();
  const xau = findContract(snapshot, 'XAUTRY', 'XAUTRYZ2026');
  const eur = findContract(snapshot, 'EURTRY', 'EURTRYZ2026');
  assert.ok(xau !== null && eur !== null);

  const xauRows = rowMap(contractDetailRows(xau.contract, xau.market));
  assert.equal(xauRows.last, '6,109.90');
  assert.equal(xauRows.bid, '—');
  assert.equal(xauRows.ask, '—');
  assert.equal(xauRows.source, 'İş Yatırım via borsapy');

  const eurRows = rowMap(contractDetailRows(eur.contract, eur.market));
  assert.equal(eurRows.last, '56.8050');
  assert.equal(eurRows.bid, '56.5500');
  assert.equal(eurRows.ask, '56.7680');
});

test('contractDetailRows shows an unavailable status as published', () => {
  const match = findContract(fixture(), 'USDTRY', 'USDTRYZ2026');
  assert.ok(match !== null);
  const contract: Contract = { ...match.contract, status: 'unavailable', last: null };
  const rows = contractDetailRows(contract, match.market);
  const status = rows.find((row) => row.key === 'status');
  assert.equal(status?.value, 'unavailable');
  assert.equal(status?.accessibilityLabel, 'Status: unavailable');
  assert.equal(rows.find((row) => row.key === 'last')?.accessibilityLabel, 'Last price: not available');
});

test('contractDetailGroups puts every row under a heading, in the rows\' order', () => {
  const snapshot = fixture();
  for (const market of Object.values(snapshot.markets)) {
    for (const contract of market.contracts) {
      const groups = contractDetailGroups(contract, market);
      assert.deepEqual(
        groups.map((group) => [group.key, group.heading]),
        [
          ['prices', 'Prices'],
          ['yield-maturity', 'Yield and maturity'],
          ['data', 'Data'],
        ],
      );
      assert.deepEqual(groups.flatMap((group) => group.rows), contractDetailRows(contract, market));
    }
  }
});

test('contractDetailGroups groups prices, then yields and maturity, then the update and source', () => {
  const match = findContract(fixture(), 'USDTRY', 'USDTRYZ2026');
  assert.ok(match !== null);
  const groups = contractDetailGroups(match.contract, match.market);
  assert.deepEqual(
    groups.map((group) => group.rows.map((row) => row.key)),
    [
      ['last', 'change', 'bid', 'ask', 'premium', 'annualized-premium'],
      ['daily-yield', 'monthly-yield', 'annual-yield', 'maturity-date', 'days-to-maturity', 'status'],
      ['updated-at', 'source'],
    ],
  );
});
