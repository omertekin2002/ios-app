import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import type { ContractPin } from '../data/market/contract-pins.ts';
import { parseMarketSnapshot, type Market } from '../data/market/schema.ts';
import {
  ALL_CONTRACTS_HEADER,
  PIN_NOT_LISTED,
  PINNED_HEADER,
  pinnedContractRowsOf,
  type PinnedContractRow,
} from './contract-pins.ts';

const FIXTURE = parseMarketSnapshot(
  JSON.parse(readFileSync(new URL('../data/market/fixtures/market.v4.json', import.meta.url), 'utf8')),
);

function marketOf(key: string): Market {
  const market = FIXTURE.markets[key];
  if (market === undefined) throw new Error(`The fixture has no market ${key}`);
  return market;
}

const USD = marketOf('USDTRY');
const EUR = marketOf('EURTRY');

function pin(market: string, symbol: string): ContractPin {
  return { market, symbol };
}

function symbolsOf(rows: readonly PinnedContractRow[]): string[] {
  return rows.map((row) => (row.kind === 'contract' ? row.contract.symbol : `!${row.row.symbol}`));
}

test('the section headers', () => {
  assert.equal(PINNED_HEADER, 'Pinned');
  assert.equal(ALL_CONTRACTS_HEADER, 'All contracts');
  assert.equal(PIN_NOT_LISTED, 'No longer listed');
});

test('nothing pinned gives no rows', () => {
  assert.deepEqual(pinnedContractRowsOf(USD, []), []);
});

test('pinned contracts are the board\'s own contracts, in the file\'s order whatever the pin order', () => {
  const pins = [pin('USDTRY', 'USDTRYH2028'), pin('USDTRY', 'USDTRYZ2026'), pin('USDTRY', 'USDTRYM2027')];
  const rows = pinnedContractRowsOf(USD, pins);
  assert.deepEqual(symbolsOf(rows), ['USDTRYZ2026', 'USDTRYM2027', 'USDTRYH2028']);
  const expected = USD.contracts.filter((c) => pins.some((p) => p.symbol === c.symbol));
  assert.deepEqual(
    rows,
    expected.map((contract) => ({ kind: 'contract', contract })),
  );
  // The very same objects the board renders, so the rows read the same.
  assert.equal(rows[0]?.kind === 'contract' ? rows[0].contract : null, USD.contracts[0]);
});

test('only the selected market\'s pins show', () => {
  const pins = [pin('EURTRY', 'EURTRYZ2026'), pin('USDTRY', 'USDTRYF2027'), pin('XAUTRY', 'XAUTRYG2027')];
  assert.deepEqual(symbolsOf(pinnedContractRowsOf(USD, pins)), ['USDTRYF2027']);
  assert.deepEqual(symbolsOf(pinnedContractRowsOf(EUR, pins)), ['EURTRYZ2026']);
  assert.deepEqual(symbolsOf(pinnedContractRowsOf(marketOf('XAUTRY'), pins)), ['XAUTRYG2027']);
  // A market with no pins of its own gives no rows, however many other markets have.
  assert.deepEqual(pinnedContractRowsOf(EUR, [pin('USDTRY', 'USDTRYZ2026')]), []);
});

test('a symbol listed only under another market is not listed here', () => {
  // EUR/TRY's symbol pinned under USD/TRY: USD/TRY does not list it.
  assert.deepEqual(symbolsOf(pinnedContractRowsOf(USD, [pin('USDTRY', 'EURTRYZ2026')])), ['!EURTRYZ2026']);
  assert.deepEqual(pinnedContractRowsOf(EUR, [pin('USDTRY', 'EURTRYZ2026')]), []);
});

test('a pinned symbol the file does not list is a no-longer-listed row after the listed ones, in pin order', () => {
  const rows = pinnedContractRowsOf(USD, [
    pin('USDTRY', 'USDTRYX2025'),
    pin('USDTRY', 'USDTRYF2027'),
    pin('USDTRY', 'USDTRYV2025'),
  ]);
  assert.deepEqual(symbolsOf(rows), ['USDTRYF2027', '!USDTRYX2025', '!USDTRYV2025']);
  assert.deepEqual(rows[1], {
    kind: 'unlisted',
    row: {
      market: 'USDTRY',
      symbol: 'USDTRYX2025',
      status: PIN_NOT_LISTED,
      accessibilityLabel: 'USDTRYX2025, no longer listed.',
    },
  });
  // Only unlisted pins still give rows.
  assert.deepEqual(symbolsOf(pinnedContractRowsOf(USD, [pin('USDTRY', 'GONE')])), ['!GONE']);
});

test('a refresh that lists the contract again shows it normally', () => {
  const without: Market = { ...USD, contracts: USD.contracts.filter((c) => c.symbol !== 'USDTRYZ2026') };
  const pins = [pin('USDTRY', 'USDTRYZ2026'), pin('USDTRY', 'USDTRYF2027')];
  assert.deepEqual(symbolsOf(pinnedContractRowsOf(without, pins)), ['USDTRYF2027', '!USDTRYZ2026']);
  assert.deepEqual(symbolsOf(pinnedContractRowsOf(USD, pins)), ['USDTRYZ2026', 'USDTRYF2027']);
});

test('a repeated pin gives one row', () => {
  const pins = [pin('USDTRY', 'USDTRYF2027'), pin('USDTRY', 'USDTRYF2027'), pin('USDTRY', 'GONE'), pin('USDTRY', 'GONE')];
  assert.deepEqual(symbolsOf(pinnedContractRowsOf(USD, pins)), ['USDTRYF2027', '!GONE']);
});
