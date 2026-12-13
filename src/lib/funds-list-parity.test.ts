import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  compareListLine,
  fundsFileOf,
  HEADER_TEST_IDS,
  listParityView,
  readListCases,
  textParityView,
  type ListCase,
} from './funds-list-parity.ts';
import { RETURN_HORIZONS } from './funds.ts';
import { DEFAULT_SEPARATORS, numberSeparators } from './separators.ts';

const casesPath = fileURLToPath(new URL('../data/funds/fixtures/list/cases.json', import.meta.url));
const sample = fileURLToPath(new URL('../data/funds/fixtures/funds.trimmed.json', import.meta.url));
const parityFolder = fileURLToPath(new URL('../data/funds/fixtures/parity/', import.meta.url));
const file = readListCases(casesPath);
const TURKISH = { decimal: ',', grouping: '.' };

type View = {
  head: { kind: string; title?: string; testID?: string; spaced?: boolean; fund?: string; code?: string; text?: string }[];
  rows: string[];
  emptyText: string | null;
  showsClearFilters: boolean;
  total: number;
  rowText: Record<string, Record<string, unknown>>;
};

function viewOf(listCase: ListCase): View {
  return listParityView(new Uint8Array(readFileSync(fundsFileOf(casesPath, listCase))), listCase) as View;
}

const views = new Map(file.cases.map((listCase) => [listCase.name, viewOf(listCase)]));

function caseNamed(name: string): ListCase {
  const found = file.cases.find((listCase) => listCase.name === name);
  assert.ok(found, name);
  return found;
}

test('every list case has a unique name, an about line and a funds file Swift reads', () => {
  const swiftCases = JSON.parse(readFileSync(`${parityFolder}cases.json`, 'utf8')) as Record<string, { swift?: string }>;
  const names = new Set<string>();
  for (const listCase of file.cases) {
    assert.match(listCase.name, /^[a-z0-9-]+$/, `${listCase.name}: a name in lower case and dashes`);
    assert.ok(!names.has(listCase.name), `${listCase.name} appears twice`);
    names.add(listCase.name);
    assert.equal(typeof listCase.about, 'string', `${listCase.name}: about`);
    assert.ok(listCase.about.trim().length > 0, `${listCase.name}: an empty about line`);
    const path = fundsFileOf(casesPath, listCase);
    assert.ok(existsSync(path), `${listCase.name}: ${listCase.funds} does not exist`);
    // The list mode needs an archive, so only the sample or a fixture Swift reads the same will do.
    if (path !== sample) {
      assert.equal(dirname(path) + '/', parityFolder, `${listCase.name}: the funds file is the sample or a parity fixture`);
      assert.equal(swiftCases[basename(path)]?.swift, 'same', `${listCase.name}: ${basename(path)} is not one Swift reads ("swift": "same")`);
    }
  }
});

test('every list case spells its filter keys right, with values of the right types', () => {
  // Both readers ignore a key they don't know, so a misspelt filter ("pin") would test the unfiltered list.
  const keys = new Set(['name', 'about', 'funds', 'query', 'horizon', 'umbrella', 'risks', 'pinned', 'separators']);
  const horizons = new Set(RETURN_HORIZONS.map((horizon) => horizon.key as string));
  const isSeparator = (value: unknown) => typeof value === 'string' && value.length > 0;
  for (const listCase of file.cases) {
    const raw = listCase as Record<string, unknown>;
    for (const key of Object.keys(raw)) assert.ok(keys.has(key), `${listCase.name}: unknown key ${key}`);
    if ('query' in raw) assert.equal(typeof raw.query, 'string', `${listCase.name}: query`);
    if ('horizon' in raw) assert.ok(horizons.has(raw.horizon as string), `${listCase.name}: horizon ${String(raw.horizon)}`);
    if ('umbrella' in raw) assert.ok(raw.umbrella === null || typeof raw.umbrella === 'string', `${listCase.name}: umbrella`);
    if ('risks' in raw) {
      assert.ok(Array.isArray(raw.risks) && raw.risks.every((risk) => typeof risk === 'number'), `${listCase.name}: risks`);
    }
    if ('pinned' in raw) {
      assert.ok(Array.isArray(raw.pinned) && raw.pinned.every((code) => typeof code === 'string'), `${listCase.name}: pinned`);
    }
    if ('separators' in raw) {
      const separators = raw.separators as Record<string, unknown>;
      assert.deepEqual(Object.keys(separators).sort(), ['decimal', 'grouping'], `${listCase.name}: separators`);
      assert.ok(isSeparator(separators.decimal) && isSeparator(separators.grouping), `${listCase.name}: separators`);
    }
  }
});

test('the list cases cover every scenario the check is for', () => {
  const all = [...file.cases];
  const with_ = (predicate: (listCase: ListCase, view: View) => boolean) =>
    all.filter((listCase) => predicate(listCase, views.get(listCase.name)!)).map((listCase) => listCase.name);
  const query = (listCase: ListCase) => (listCase.query ?? '').trim() !== '';
  const filters = (listCase: ListCase) => (listCase.umbrella ?? null) !== null || (listCase.risks ?? []).length > 0;
  const plain = (listCase: ListCase) => !query(listCase) && !filters(listCase);
  const pinned = (listCase: ListCase) => listCase.pinned ?? [];
  const scenarios: Record<string, string[]> = {
    'no filter, no pins': with_((c) => plain(c) && pinned(c).length === 0),
    'no filter, with pins': with_((c, v) => plain(c) && v.head.some((item) => item.kind === 'pinned')),
    'a pinned code the file does not list': with_((c, v) => plain(c) && v.head.some((item) => item.kind === 'unlisted')),
    'a repeated pin': with_((c) => new Set(pinned(c)).size < pinned(c).length),
    'a one-word query': with_((c, v) => query(c) && c.query!.trim().split(/\s+/).length === 1 && v.rows.length > 0),
    'a two-word query': with_((c, v) => query(c) && c.query!.trim().split(/\s+/).length === 2 && v.rows.length > 0),
    'isik finds IŞIK and ışık': with_((c, v) => c.query === 'isik' && v.rows.length >= 2),
    'degisken finds DEĞİŞKEN and DEĞIŞKEN': with_((c, v) => {
      const names = v.rows.map((row) => v.rowText[row]!.name as string);
      return c.query === 'degisken' && names.some((n) => /DEĞİŞKEN/.test(n)) && names.some((n) => /DEĞIŞKEN/.test(n));
    }),
    'a query that matches nothing, alone': with_((c, v) => query(c) && !filters(c) && v.rows.length === 0),
    'a query that matches nothing, with filters': with_((c, v) => query(c) && filters(c) && v.rows.length === 0),
    'an umbrella filter': with_((c, v) => (c.umbrella ?? null) !== null && v.rows.length > 0),
    'an umbrella the file does not have': with_((c, v) => (c.umbrella ?? null) !== null && v.rows.length === 0 && !query(c)),
    'a risk filter over a fund without a risk': with_((c, v) => {
      if ((c.risks ?? []).length === 0) return false;
      const unfiltered = viewOf({ ...c, risks: [], query: '', umbrella: null });
      return Object.values(unfiltered.rowText).some((row) => row.risk === '—') && v.rows.length > 0;
    }),
    'umbrella, risk and query combined': with_((c, v) => query(c) && (c.umbrella ?? null) !== null && (c.risks ?? []).length > 0 && v.rows.length > 0),
    'horizon ties and funds without a return': with_((c) => c.funds.endsWith('accept-horizon-ties.json')),
    'a query that keeps every fund': with_((c, v) => query(c) && v.rows.length === v.total && v.total > 0),
    'an umbrella filter that keeps every fund': with_((c, v) => (c.umbrella ?? null) !== null && v.rows.length === v.total && v.total > 0),
    'a risk filter that keeps every fund': with_((c, v) => (c.risks ?? []).length > 0 && v.rows.length === v.total && v.total > 0),
    'duplicate codes, pinned': with_((c, v) => c.funds.endsWith('accept-duplicate-codes.json') && v.head.filter((item) => item.kind === 'pinned').length > 1),
    'duplicate codes, searched': with_((c, v) => c.funds.endsWith('accept-duplicate-codes.json') && query(c) && v.rows.length > 1),
    'Turkish separators': with_((c) => c.separators?.decimal === ',' && c.separators.grouping === '.'),
    'en-US separators': with_((c) => (c.separators ?? DEFAULT_SEPARATORS).decimal === '.'),
  };
  for (const horizon of ['1m', '3m', '6m', 'ytd', '1y', '3y', '5y']) {
    scenarios[`the ${horizon} horizon`] = with_((c) => (c.horizon ?? '1y') === horizon);
  }
  for (const [scenario, cases] of Object.entries(scenarios)) {
    assert.ok(cases.length > 0, `no list case covers: ${scenario}`);
  }
});

test('the text table holds the inputs the check is for, with both separator sets', () => {
  const { text } = file;
  assert.deepEqual(text.separators, [DEFAULT_SEPARATORS, TURKISH]);
  for (const input of ['i ı İ I', 'ç ğ ö ş ü â î û', 'Ç Ğ Ö Ş Ü Â Î Û', 'ß', 'ﬁ', '']) assert.ok(text.fold.includes(input), input);
  assert.ok(text.fold.some((input) => input.includes('ς')), 'a final sigma');
  assert.ok(text.fold.some((input) => input.includes('̇')), 'a combining dot above');
  assert.ok(text.fold.some((input) => /\p{Extended_Pictographic}/u.test(input)), 'an emoji');
  for (const input of ['0', '-0', '0.005', '1.005', '-1.005', '2.675', '999.995', '1234567.891', '1e21', '-1e-7']) {
    assert.ok(text.percent.includes(input), input);
  }
  for (const input of [0, 1, 999, 1000, 1078, 1234567]) {
    assert.ok(text.count.some(([shown, total]) => shown === input && total === input), `${input} of ${input}`);
  }
  assert.ok(text.count.some(([shown, total]) => shown < total && total >= 1000), 'fewer shown than a grouped total');
  assert.ok(text.count.every((pair) => Array.isArray(pair) && pair.length === 2), 'count entries are [shown, total]');
  // Including where String(number) switches to and from exponent form (1e21 and 1e-7).
  for (const input of ['1', '2', '3', '4', '5', '6', '7', '0', '-0', '1.5', '1e20', '1e21', '1e-6', '1e-7']) {
    assert.ok(text.number.includes(input), input);
  }
  for (const whitespace of [' ', '　', '﻿']) {
    for (const filters of [false, true]) {
      assert.ok(
        text.noMatch.some((entry) => entry.query.includes(whitespace) && entry.filters === filters),
        `a no-match query with U+${whitespace.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}, filters ${filters}`,
      );
    }
  }
  for (const query of ['', '  xyz  ']) {
    for (const filters of [false, true]) assert.ok(text.noMatch.some((entry) => entry.query === query && entry.filters === filters));
  }
});

test('the headers are the ones the Funds list components render: test ids, and only All funds spaced', () => {
  const source = (name: string) => readFileSync(new URL(`../components/${name}`, import.meta.url), 'utf8');
  assert.match(source('FundsList.tsx'), new RegExp(`<SectionHeader title=\\{FUNDS_HEADER\\} testID="${HEADER_TEST_IDS.funds}" />`));
  const section = source('PinnedSection.tsx');
  assert.match(section, /import \{ PINNED_HEADER \} from '..\/lib\/contract-pins.ts';/);
  assert.match(section, new RegExp(`<SectionHeader title=\\{PINNED_HEADER\\} testID="${HEADER_TEST_IDS.pinned}" />`));
  assert.match(section, /<SectionHeader title=\{allHeader\} spaced testID=\{allHeaderTestID\} \/>/);
  assert.match(source('PinnedFunds.tsx'), new RegExp(`allHeader=\\{ALL_FUNDS_HEADER\\} allHeaderTestID="${HEADER_TEST_IDS.allFunds}"`));
});

test('the row text is every field of a FundRow', () => {
  const view = views.get('sample-no-filter')!;
  const keys = Object.keys(view.rowText['AAL@0']!).sort();
  assert.deepEqual(keys, ['accessibilityLabel', 'code', 'horizonLabel', 'name', 'returnText', 'returnValue', 'risk', 'umbrella']);
});

test('the list view follows FundsList.tsx: pins in list order, then unlisted codes in pin order', () => {
  const view = views.get('sample-pin-unlisted')!;
  assert.deepEqual(
    view.head.map((item) => item.kind),
    ['header', 'pinned', 'unlisted', 'unlisted', 'header'],
  );
  assert.deepEqual(view.head[0], { kind: 'header', title: 'Pinned', testID: 'pinned-header', spaced: false });
  assert.deepEqual(view.head.at(-1), { kind: 'header', title: 'All funds', testID: 'all-funds-header', spaced: true });
  assert.deepEqual(
    view.head.filter((item) => item.kind === 'unlisted').map((item) => item.code),
    ['ZZZ', 'GONE'],
  );
  const pins = views.get('sample-pins')!;
  // Pinned AAL then DHV; DHV comes first in the list.
  assert.deepEqual(pins.head.filter((item) => item.kind === 'pinned').map((item) => item.fund), ['DHV@9', 'AAL@0']);
  assert.equal(pins.rows.length, 12);
  assert.equal(views.get('sample-no-filter')!.head[0]!.testID, 'funds-header');
});

test('the list view shows the count line while filtering and the no-match text when nothing is left', () => {
  const searching = views.get('sample-pins-while-searching')!;
  assert.deepEqual(searching.head, [{ kind: 'count', text: '3 of 12 funds' }]);
  assert.equal(searching.emptyText, null);
  const none = views.get('sample-query-no-match')!;
  assert.deepEqual(none.head, []);
  assert.deepEqual(none.rows, []);
  assert.equal(none.emptyText, 'No funds match “xyz”.');
  assert.equal(none.showsClearFilters, false);
  const filtered = views.get('sample-query-no-match-with-filter')!;
  assert.equal(filtered.emptyText, 'No funds match “xyz” with these filters.');
  assert.equal(filtered.showsClearFilters, true);
});

test('row text uses the case separators and leaves the app separators as they were', () => {
  const before = numberSeparators();
  const view = viewOf(caseNamed('sample-tr'));
  assert.equal(numberSeparators(), before);
  assert.equal(view.rowText['DHV@9']!.returnText, '104,41%');
  assert.match(view.rowText['DHV@9']!.accessibilityLabel as string, /1-year return 104,41%\.$/);
  // The same file with en-US separators gives the en-US row text (rows are cached per separators).
  assert.equal(views.get('sample-no-filter')!.rowText['DHV@9']!.returnText, '104.41%');
});

test('the text view runs each rule with the given separators', () => {
  const view = textParityView(file.text, TURKISH) as {
    percent: Record<string, string>;
    count: Record<string, string>;
    number: Record<string, string>;
    fold: Record<string, string>;
  };
  assert.equal(view.percent['1234567.891'], '1.234.567,89%');
  assert.equal(view.percent['-0'], '-0,00%');
  assert.equal(view.count['1078 of 1078'], '1.078 of 1.078 funds');
  assert.equal(view.count['3 of 1078'], '3 of 1.078 funds');
  assert.equal(view.count['1 of 1'], '1 of 1 fund');
  assert.equal(view.number['1e-7'], '1e-7');
  assert.equal(view.number['1e-6'], '0.000001');
  assert.equal(view.number['1e21'], '1e+21');
  assert.equal(view.number['-0'], '0');
  assert.equal(view.fold['i ı İ I'], 'I I I I');
});

test('compareListLine finds the first difference, names a no-match query, and reports harness errors', () => {
  const typescript = { rows: ['A@0', 'B@1'], noMatch: [{ query: ' a ', filters: true, text: 'x' }] };
  assert.deepEqual(compareListLine(typescript, JSON.stringify(typescript)), { kind: 'same' });

  const rows = compareListLine(typescript, JSON.stringify({ ...typescript, rows: ['B@1', 'A@0'] }));
  assert.equal(rows.kind, 'mismatch');
  assert.equal(rows.kind === 'mismatch' && rows.where, 'rows[0]');

  const text = compareListLine(typescript, JSON.stringify({ ...typescript, noMatch: [{ query: ' a ', filters: true, text: 'y' }] }));
  assert.equal(text.kind, 'mismatch');
  assert.equal(text.kind === 'mismatch' && text.where, 'noMatch[0] (query " a ", filters).text');
  assert.equal(text.kind === 'mismatch' && text.difference.typescript, '"x"');
  assert.equal(text.kind === 'mismatch' && text.difference.swift, '"y"');

  // Booleans and -0 compare exactly.
  const flags = compareListLine({ showsClearFilters: true, value: -0 }, '{"showsClearFilters":true,"value":0.0}');
  assert.equal(flags.kind === 'mismatch' && flags.where, 'value');

  assert.deepEqual(compareListLine(typescript, 'ERROR VadeFundsBuilder declines x.json'), {
    kind: 'error',
    message: 'ERROR VadeFundsBuilder declines x.json',
  });
  assert.equal(compareListLine(typescript, 'not json').kind, 'error');
});
