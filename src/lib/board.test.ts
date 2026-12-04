import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Contract, Market } from '../data/market/schema.ts';
import { contractAccessibilityLabel, isAvailable, spotAccessibilityLabel } from './board.ts';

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
};

test('reads a row as one sentence with its values', () => {
  assert.equal(
    contractAccessibilityLabel(contract, 4),
    'Dec 2026 contract: last price 52.1200, annual yield 35.44%, 30 days to maturity.',
  );
});

test('says when values or the contract are not available', () => {
  const unavailable = { ...contract, last: null, annualizedYieldPercent: null, status: 'unavailable', daysToMaturity: 1 };
  assert.equal(isAvailable(unavailable), false);
  assert.equal(
    contractAccessibilityLabel(unavailable, 4),
    'Dec 2026 contract: last price not available, annual yield not available, 1 day to maturity. Status: unavailable.',
  );
});

test('reads the spot header', () => {
  const market: Market = {
    key: 'XAUTRY',
    pair: 'XAU/TRY',
    priceDigits: 2,
    spot: { last: 5890.61268744239, changePercent: -0.1415280514809493, updatedAt: null },
    contracts: [contract],
  };
  assert.equal(spotAccessibilityLabel(market), 'XAU/TRY spot 5,890.61, change -0.14%.');
  assert.equal(
    spotAccessibilityLabel({ ...market, spot: { ...market.spot, changePercent: null } }),
    'XAU/TRY spot 5,890.61, change not available.',
  );
});
