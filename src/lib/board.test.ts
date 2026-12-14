import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Contract, Market } from '../data/market/schema.ts';
import { contractAccessibilityLabel, isAvailable, spotAccessibilityLabel } from './board.ts';
import { DEFAULT_SEPARATORS, setNumberSeparators } from './separators.ts';

const contract: Contract = {
  symbol: 'USDTRYZ2026',
  label: 'Dec 2026',
  maturityDate: '2026-12-31',
  daysToMaturity: 30,
  last: 52.12,
  bid: 52.119,
  ask: 52.129,
  changePercent: -0.07,
  premiumPercent: 2.5244179054214166,
  annualizedYieldPercent: 35.43543236628539,
  updatedAt: '2026-12-01T18:09:00+03:00',
  status: 'available',
  annualizedPremiumPercent: 30.713751182627234,
  dailyYieldPercent: 0.08313723214516955,
  monthlyYieldPercent: 2.5244179054217053,
  source: 'TradingView via borsapy',
  open: 52.15,
  high: 52.15,
  low: 52.093,
  volume: 313576,
};

test('reads a row as one sentence with its values', () => {
  assert.equal(
    contractAccessibilityLabel(contract, 4),
    'Dec 2026 contract: last price 52.1200, price change -0.07%, annual yield 35.44%, 30 days to maturity.',
  );
});

test('reads the published price change after the last price, with its sign', () => {
  const labelWith = (changePercent: number | null) => contractAccessibilityLabel({ ...contract, changePercent }, 4);
  assert.equal(
    labelWith(0.29),
    'Dec 2026 contract: last price 52.1200, price change +0.29%, annual yield 35.44%, 30 days to maturity.',
  );
  assert.equal(
    labelWith(-0.74),
    'Dec 2026 contract: last price 52.1200, price change -0.74%, annual yield 35.44%, 30 days to maturity.',
  );
  assert.equal(
    labelWith(0),
    'Dec 2026 contract: last price 52.1200, price change 0.00%, annual yield 35.44%, 30 days to maturity.',
  );
  // Missing: said so, never computed from the price, bid or ask.
  assert.equal(
    labelWith(null),
    'Dec 2026 contract: last price 52.1200, price change not available, annual yield 35.44%, 30 days to maturity.',
  );
});

test('reads the price change with the device\'s separators', () => {
  setNumberSeparators({ decimal: ',', grouping: '.' });
  try {
    assert.equal(
      contractAccessibilityLabel(contract, 4),
      'Dec 2026 contract: last price 52,1200, price change -0,07%, annual yield 35,44%, 30 days to maturity.',
    );
  } finally {
    setNumberSeparators(DEFAULT_SEPARATORS);
  }
});

test('says when values or the contract are not available', () => {
  const unavailable = {
    ...contract,
    last: null,
    changePercent: null,
    annualizedYieldPercent: null,
    status: 'unavailable',
    daysToMaturity: 1,
  };
  assert.equal(isAvailable(unavailable), false);
  assert.equal(
    contractAccessibilityLabel(unavailable, 4),
    'Dec 2026 contract: last price not available, price change not available, annual yield not available, ' +
      '1 day to maturity. Status: unavailable.',
  );
  // An unavailable contract that still publishes a change reads it.
  assert.equal(
    contractAccessibilityLabel({ ...unavailable, changePercent: 0.01 }, 4),
    'Dec 2026 contract: last price not available, price change +0.01%, annual yield not available, ' +
      '1 day to maturity. Status: unavailable.',
  );
});

test('reads the spot header', () => {
  const market: Market = {
    key: 'XAUTRY',
    pair: 'XAU/TRY',
    priceDigits: 2,
    spot: { last: 5890.61268744239, changePercent: -0.1415280514809493, updatedAt: null },
    spotTrend: null,
    contracts: [contract],
  };
  assert.equal(spotAccessibilityLabel(market), 'XAU/TRY spot 5,890.61, change -0.14%.');
  assert.equal(
    spotAccessibilityLabel({ ...market, spot: { ...market.spot, changePercent: null } }),
    'XAU/TRY spot 5,890.61, change not available.',
  );
});

test('reads the earlier published yield after the annual yield when the row shows one', () => {
  assert.equal(
    contractAccessibilityLabel(contract, 4, 35.12),
    'Dec 2026 contract: last price 52.1200, price change -0.07%, annual yield 35.44%, was 35.12%, 30 days to maturity.',
  );
  // Without one, or with none to show, the label is unchanged.
  const plain = contractAccessibilityLabel(contract, 4);
  assert.equal(contractAccessibilityLabel(contract, 4, null), plain);
  assert.equal(contractAccessibilityLabel(contract, 4, Number.NaN), plain);
  // No current yield: nothing to compare it with, so no "was".
  assert.equal(
    contractAccessibilityLabel({ ...contract, annualizedYieldPercent: null }, 4, 35.12),
    contractAccessibilityLabel({ ...contract, annualizedYieldPercent: null }, 4),
  );
  setNumberSeparators({ decimal: ',', grouping: '.' });
  try {
    assert.match(contractAccessibilityLabel(contract, 4, 35.12), /annual yield 35,44%, was 35,12%, 30 days/);
  } finally {
    setNumberSeparators(DEFAULT_SEPARATORS);
  }
});

test('ends the row\'s label with the spoken last-update cue when the row shows one', () => {
  const cue = { text: 'Last update Fri 18:09', spoken: 'Last update Friday 18:09' };
  assert.equal(
    contractAccessibilityLabel(contract, 4, null, cue),
    'Dec 2026 contract: last price 52.1200, price change -0.07%, annual yield 35.44%, 30 days to maturity. ' +
      'Last update Friday 18:09.',
  );
  // After the earlier yield and the status, as the label's last sentence.
  assert.equal(
    contractAccessibilityLabel({ ...contract, status: 'unavailable' }, 4, 35.12, {
      text: 'Last update 4 Dec 18:09',
      spoken: 'Last update 4 December 18:09',
    }),
    'Dec 2026 contract: last price 52.1200, price change -0.07%, annual yield 35.44%, was 35.12%, 30 days to maturity. ' +
      'Status: unavailable. Last update 4 December 18:09.',
  );
  // No cue: the label is unchanged.
  assert.equal(contractAccessibilityLabel(contract, 4, null, null), contractAccessibilityLabel(contract, 4));
});
