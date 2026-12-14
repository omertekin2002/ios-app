import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { parseMarketSnapshot, type Contract, type MarketSnapshot } from '../data/market/schema.ts';
import { contractDetailGroups, contractDetailRows, contractDetailTitle, findContract } from './contract-detail.ts';
import { formatPrice } from './format.ts';
import { DEFAULT_SEPARATORS, setNumberSeparators } from './separators.ts';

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
      'Open',
      'High',
      'Low',
      'Volume',
      'Updated at',
      'Daily yield',
      'Monthly yield',
      'Annual yield',
      'Maturity date',
      'Days to maturity',
      'Status',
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
    open: '52.1500',
    high: '52.1500',
    low: '52.0930',
    volume: '313,576',
    'updated-at': '2026-12-01 18:09 (UTC+03:00)',
    'daily-yield': '0.083%',
    'monthly-yield': '2.52%',
    'annual-yield': '35.44%',
    'maturity-date': '2026-12-31',
    'days-to-maturity': '30 days',
    status: 'available',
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
    open: null,
    high: null,
    low: null,
    volume: null,
  };
  const rows = contractDetailRows(contract, match.market);
  const missing = rows.filter((row) => !['maturity-date', 'days-to-maturity', 'status'].includes(row.key));
  assert.equal(missing.length, 15);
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
          ['session', 'Session'],
          ['yield-maturity', 'Yield and maturity'],
          ['data', 'Data'],
        ],
      );
      assert.deepEqual(groups.flatMap((group) => group.rows), contractDetailRows(contract, market));
    }
  }
});

test('contractDetailGroups groups prices, then the session with its update time, then yields and maturity, then the source', () => {
  const match = findContract(fixture(), 'USDTRY', 'USDTRYZ2026');
  assert.ok(match !== null);
  const groups = contractDetailGroups(match.contract, match.market);
  assert.deepEqual(
    groups.map((group) => group.rows.map((row) => row.key)),
    [
      ['last', 'change', 'bid', 'ask', 'premium', 'annualized-premium'],
      ['open', 'high', 'low', 'volume', 'updated-at'],
      ['daily-yield', 'monthly-yield', 'annual-yield', 'maturity-date', 'days-to-maturity', 'status'],
      ['source'],
    ],
  );
});

test('the Session rows show the published values in the market\'s price digits, a volume of 0 as "0"', () => {
  const snapshot = fixture();
  const xau = findContract(snapshot, 'XAUTRY', 'XAUTRYZ2026');
  assert.ok(xau !== null);
  const xauRows = contractDetailRows(xau.contract, xau.market);
  const xauValues = rowMap(xauRows);
  assert.equal(xauValues.open, formatPrice(xau.contract.open, 2));
  assert.match(xauValues.open!, /^[\d,]+\.\d{2}$|^—$/);

  const usd = findContract(snapshot, 'USDTRY', 'USDTRYZ2026');
  assert.ok(usd !== null);
  const zero = rowMap(contractDetailRows({ ...usd.contract, volume: 0 }, usd.market));
  assert.equal(zero.volume, '0');
  const fractional = rowMap(contractDetailRows({ ...usd.contract, volume: 1234567.25 }, usd.market));
  assert.equal(fractional.volume, '1,234,567.25');

  const rows = contractDetailRows({ ...usd.contract, volume: 4 }, usd.market);
  assert.equal(rows.find((row) => row.key === 'volume')?.accessibilityLabel, 'Volume: 4');
  assert.equal(rows.find((row) => row.key === 'open')?.accessibilityLabel, 'Open: 52.1500');
});

test('the Session rows use the separators set for the device', () => {
  const match = findContract(fixture(), 'USDTRY', 'USDTRYZ2026');
  assert.ok(match !== null);
  setNumberSeparators({ decimal: ',', grouping: '.' });
  try {
    const values = rowMap(contractDetailRows(match.contract, match.market));
    assert.equal(values.open, '52,1500');
    assert.equal(values.low, '52,0930');
    assert.equal(values.volume, '313.576');
  } finally {
    setNumberSeparators(DEFAULT_SEPARATORS);
  }
});

test('no row shows the turnover or anything computed from the session values', () => {
  const snapshot = fixture();
  for (const market of Object.values(snapshot.markets)) {
    for (const contract of market.contracts) {
      const keys = contractDetailRows(contract, market).map((row) => row.key);
      assert.deepEqual(
        keys.filter((key) => ['open', 'high', 'low', 'volume', 'updated-at'].includes(key) || /turnover|range|liquid/.test(key)),
        ['open', 'high', 'low', 'volume', 'updated-at'],
      );
    }
  }
});
