import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { parseFundsSnapshot } from '../data/funds/schema.ts';
import { fundRowOf, fundRowsOf, RETURN_HORIZONS } from './funds.ts';
import { PIN_NOT_LISTED, pinButtonOf, pinnedRowsOf, type PinnedRow } from './pins.ts';

const FIXTURE = parseFundsSnapshot(
  JSON.parse(readFileSync(new URL('../data/funds/fixtures/funds.trimmed.json', import.meta.url), 'utf8')),
);

function fundOf(code: string) {
  const fund = FIXTURE.funds.find((f) => f.code === code);
  if (fund === undefined) throw new Error(`The fixture has no fund ${code}`);
  return fund;
}

function codesOf(rows: readonly PinnedRow[]): string[] {
  return rows.map((row) => `${row.kind === 'unlisted' ? '!' : ''}${row.row.code}`);
}

test('nothing pinned gives no rows', () => {
  assert.deepEqual(pinnedRowsOf(FIXTURE, [], '1y'), []);
});

test('pinned funds use the main list\'s row text and order for every horizon', () => {
  const pinned = ['BPV', 'AAL', 'DHV', 'AES', 'BAG'];
  for (const { key } of RETURN_HORIZONS) {
    const expected = fundRowsOf(FIXTURE, key).filter((row) => pinned.includes(row.code));
    const rows = pinnedRowsOf(FIXTURE, pinned, key);
    assert.deepEqual(
      rows,
      expected.map((row) => ({ kind: 'fund', row })),
      `horizon ${key}`,
    );
  }
});

test('highest return first, funds without one last, ties by code, whatever the pin order', () => {
  // 1 yr: DHV 104.41, AAL 39.1071, AES 0, then BAG and BPV without one.
  assert.deepEqual(codesOf(pinnedRowsOf(FIXTURE, ['BPV', 'AES', 'BAG', 'AAL', 'DHV'], '1y')), [
    'DHV',
    'AAL',
    'AES',
    'BAG',
    'BPV',
  ]);
  const row = pinnedRowsOf(FIXTURE, ['AAL'], '1y')[0];
  assert.deepEqual(row, { kind: 'fund', row: fundRowOf(fundOf('AAL'), '1y') });
  assert.equal(row?.kind === 'fund' ? row.row.returnText : '', '39.11%');
});

test('a changed horizon reorders the pinned rows', () => {
  const pinned = ['DHV', 'AAL', 'BPV'];
  const order = (horizon: Parameters<typeof pinnedRowsOf>[2]) =>
    fundRowsOf(FIXTURE, horizon)
      .map((row) => row.code)
      .filter((code) => pinned.includes(code));
  assert.deepEqual(codesOf(pinnedRowsOf(FIXTURE, pinned, '1y')), order('1y'));
  assert.deepEqual(codesOf(pinnedRowsOf(FIXTURE, pinned, '1m')), order('1m'));
  // BPV publishes only a 1-month return: last by 1 yr, ranked by its return on 1 mo.
  assert.equal(codesOf(pinnedRowsOf(FIXTURE, pinned, '1y')).at(-1), 'BPV');
  assert.notDeepEqual(order('1m'), order('1y'));
});

test('a pinned code the file does not list is a no-longer-listed row after the listed ones, in pin order', () => {
  const rows = pinnedRowsOf(FIXTURE, ['ZZZ', 'AAL', 'NOPE'], '1y');
  assert.deepEqual(codesOf(rows), ['AAL', '!ZZZ', '!NOPE']);
  assert.deepEqual(rows[1], {
    kind: 'unlisted',
    row: { code: 'ZZZ', status: PIN_NOT_LISTED, accessibilityLabel: 'ZZZ, no longer listed.' },
  });
  assert.equal(PIN_NOT_LISTED, 'No longer listed');

  // Only unlisted pins still give rows.
  assert.deepEqual(codesOf(pinnedRowsOf(FIXTURE, ['NOPE'], '1y')), ['!NOPE']);
});

test('a refresh that lists the fund again shows it normally', () => {
  const without = { ...FIXTURE, funds: FIXTURE.funds.filter((f) => f.code !== 'AAL') };
  assert.deepEqual(codesOf(pinnedRowsOf(without, ['AAL', 'DHV'], '1y')), ['DHV', '!AAL']);
  assert.deepEqual(codesOf(pinnedRowsOf(FIXTURE, ['AAL', 'DHV'], '1y')), ['DHV', 'AAL']);
});

test('a repeated pinned code gives one row', () => {
  assert.deepEqual(codesOf(pinnedRowsOf(FIXTURE, ['AAL', 'AAL', 'NOPE', 'NOPE'], '1y')), ['AAL', '!NOPE']);
});

test('the pin button says what it will do and is selected when pinned', () => {
  assert.deepEqual(pinButtonOf('AAL', false), { icon: '☆', accessibilityLabel: 'Pin AAL', selected: false });
  assert.deepEqual(pinButtonOf('AAL', true), { icon: '★', accessibilityLabel: 'Unpin AAL', selected: true });
  // The contract detail screen's star names the contract's symbol.
  assert.deepEqual(pinButtonOf('USDTRYZ2026', false), {
    icon: '☆',
    accessibilityLabel: 'Pin USDTRYZ2026',
    selected: false,
  });
  assert.deepEqual(pinButtonOf('USDTRYZ2026', true), {
    icon: '★',
    accessibilityLabel: 'Unpin USDTRYZ2026',
    selected: true,
  });
});
