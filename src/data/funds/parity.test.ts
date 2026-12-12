import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  codeOrderOf,
  compareFundsOutcomes,
  fundsFailureOf,
  swiftFundsOutcome,
  swiftOutcomeOf,
  typeScriptFundsOutcome,
  type FundsSwiftExpectation,
} from './parity.ts';
import { parseFundsSnapshot, seriesDatesOf } from './schema.ts';

const fixtures = new URL('./fixtures/', import.meta.url);
const parityFolder = new URL('./fixtures/parity/', import.meta.url);

function fixtureBytes(url: URL): Uint8Array {
  return new Uint8Array(readFileSync(url));
}

function encode(json: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(json));
}

/** The TypeScript view of a file, parsed back. */
function view(bytes: Uint8Array): {
  priceDates: string[] | null;
  skipped: number;
  funds: Record<string, unknown>[];
  orders: Record<string, string[]>;
} {
  const outcome = typeScriptFundsOutcome(bytes);
  assert.equal(outcome.kind, 'accepted', JSON.stringify(outcome));
  return JSON.parse(outcome.kind === 'accepted' ? outcome.canonical : '');
}

test('the view keeps missing values as null and series dated by priceDates', () => {
  const read = view(
    encode({
      fetchedAt: '2026-12-03T07:15:32Z',
      priceDates: ['2026-12-01', '2026-12-02'],
      funds: [
        { code: 'AAA', name: 'A', returns: { '1y': 0, '3y': 'x' }, size: null, risk: 2.5, prices: [1, null] },
        { code: 'BBB', name: 'B', umbrella: 'U', risk: '-0', size: '-0', prices: [1, 2, 3] },
        { name: 'skipped' },
      ],
    }),
  );
  assert.deepEqual(read.priceDates, ['2026-12-01', '2026-12-02']);
  assert.equal(read.skipped, 1);
  assert.deepEqual(read.funds[0], {
    code: 'AAA',
    name: 'A',
    umbrella: null,
    risk: null,
    size: null,
    returns: { '1m': null, '3m': null, '6m': null, ytd: null, '1y': 0, '3y': null, '5y': null },
    latestPrice: null,
    priceHistory: [
      { date: '2026-12-01', price: 1 },
      { date: '2026-12-02', price: null },
    ],
    lookup: 0,
  });
  // A list of the wrong length gives no series.
  assert.equal(read.funds[1]!.umbrella, 'U');
  assert.equal(read.funds[1]!.priceHistory, null);
  // -0 is kept as -0 (JSON.stringify would write it as 0, so the bytes are written by hand).
  const zeros = view(new TextEncoder().encode('{"fetchedAt":"2026-12-03","funds":[{"code":"Z","name":"z","risk":-0,"size":-0}]}'));
  assert.ok(Object.is(zeros.funds[0]!.risk, -0));
  assert.ok(Object.is(zeros.funds[0]!.size, -0));
});

test('the orders are sortFundsBy for each horizon and UTF-8 code order, as code@position', () => {
  const read = view(
    encode({
      fetchedAt: '2026-12-03T07:15:32Z',
      funds: [
        { code: 'B', name: 'b', returns: { '1y': 1 } },
        { code: 'A', name: 'a', returns: { '1y': 1 } },
        { code: 'Ａ', name: 'fullwidth', returns: { '1y': 2 } },
        { code: '\u{1F600}', name: 'emoji', returns: { '1y': 2 } },
        { code: 'A', name: 'second a' },
      ],
    }),
  );
  // Ties by code in UTF-16 order (the emoji's surrogates sort before U+FF21), then file order; missing last.
  assert.deepEqual(read.orders['1y'], ['\u{1F600}@3', 'Ａ@2', 'A@1', 'B@0', 'A@4']);
  assert.deepEqual(read.orders['1m'], ['A@1', 'A@4', 'B@0', '\u{1F600}@3', 'Ａ@2']);
  // By code in UTF-8 order (U+FF21 is EF BC A1, the emoji F0 9F 98 80), then file order.
  assert.deepEqual(read.orders.code, ['A@1', 'A@4', 'B@0', 'Ａ@2', '\u{1F600}@3']);
  assert.deepEqual(Object.keys(read.orders).sort(), ['1m', '1y', '3m', '3y', '5y', '6m', 'code', 'ytd']);
  // A lookup by code finds the first fund in file order with it.
  assert.deepEqual(
    read.funds.map((fund) => fund.lookup),
    [0, 1, 2, 3, 1],
  );
});

test('codeOrderOf orders by UTF-8 bytes, then position', () => {
  const snapshot = parseFundsSnapshot({
    fetchedAt: '2026-12-03T07:15:32Z',
    funds: [
      { code: 'b', name: 'x' },
      { code: 'B', name: 'x' },
      { code: 'B', name: 'x' },
      { code: 'İ', name: 'x' },
      { code: 'I', name: 'x' },
    ],
  });
  assert.deepEqual(codeOrderOf(snapshot.funds), [1, 2, 4, 0, 3]);
});

test('seriesDatesOf is priceDates when every one is a non-empty string', () => {
  assert.deepEqual(seriesDatesOf({ priceDates: ['a', 'b'] }), ['a', 'b']);
  assert.deepEqual(seriesDatesOf({ priceDates: [] }), []);
  assert.equal(seriesDatesOf({ priceDates: ['a', ''] }), null);
  assert.equal(seriesDatesOf({ priceDates: ['a', 1] }), null);
  assert.equal(seriesDatesOf({ priceDates: 'a' }), null);
  assert.equal(seriesDatesOf({}), null);
  assert.equal(seriesDatesOf([]), null);
});

test('swiftFundsOutcome reads DECLINED, INVALID and Swift number forms', () => {
  assert.deepEqual(swiftFundsOutcome('DECLINED'), { kind: 'declined' });
  assert.deepEqual(swiftFundsOutcome('INVALID'), { kind: 'invalid' });
  assert.deepEqual(swiftFundsOutcome('{"skipped":2.0,"funds":[{"size":-0.0,"risk":4.0}]}'), {
    kind: 'accepted',
    canonical: '{"funds":[{"risk":4,"size":-0}],"skipped":2}',
  });
  assert.throws(() => swiftFundsOutcome('ERROR cannot read x.json'), /neither JSON, DECLINED nor INVALID/);
});

test('compareFundsOutcomes names the fund at a differing field', () => {
  const typescript = typeScriptFundsOutcome(
    encode({ fetchedAt: '2026-12-03T07:15:32Z', funds: [{ code: 'AAA', name: 'a', returns: { '1y': 1 } }] }),
  );
  assert.equal(typescript.kind, 'accepted');
  if (typescript.kind !== 'accepted') return;
  assert.deepEqual(compareFundsOutcomes(typescript, swiftFundsOutcome(typescript.canonical)), { kind: 'same' });

  // A missing value read as 0 is a difference, not a match.
  const swift = typescript.canonical.replace('"1m":null', '"1m":0');
  const result = compareFundsOutcomes(typescript, swiftFundsOutcome(swift));
  assert.equal(result.kind, 'mismatch');
  if (result.kind !== 'mismatch') return;
  assert.equal(result.where, 'funds[0] (AAA).returns."1m"');
  assert.deepEqual([result.difference.typescript, result.difference.swift], ['null', '0']);
  assert.match(fundsFailureOf(result) ?? '', /differs at funds\[0\] \(AAA\)\.returns\."1m"/);

  // An order difference names the horizon and the position.
  const swapped = compareFundsOutcomes(typescript, swiftFundsOutcome(typescript.canonical.replace('"1y":["AAA@0"]', '"1y":["BBB@0"]')));
  assert.equal(swapped.kind === 'mismatch' ? swapped.where : swapped.kind, 'orders."1y"[0]');
});

test('Swift may decline a file JavaScript reads, but never call it invalid or accept a rejected one', () => {
  const accepted = { kind: 'accepted', canonical: '{"a":1}' } as const;
  const rejected = { kind: 'declined', reason: 'InvalidFundsDataError: no' } as const;
  const cases: [Parameters<typeof compareFundsOutcomes>[1], typeof accepted | typeof rejected, string, FundsSwiftExpectation][] = [
    [{ kind: 'declined' }, accepted, 'swift-only-decline', 'decline'],
    [{ kind: 'invalid' }, accepted, 'swift-invalid-accepted', 'invalid'],
    [{ kind: 'declined' }, rejected, 'both-refuse', 'decline'],
    [{ kind: 'invalid' }, rejected, 'both-refuse', 'invalid'],
    [accepted, rejected, 'swift-accepts-rejected', 'same'],
  ];
  for (const [swift, typescript, kind, outcome] of cases) {
    const result = compareFundsOutcomes(typescript, swift);
    assert.equal(result.kind, kind);
    assert.equal(swiftOutcomeOf(result), outcome);
  }
  assert.equal(fundsFailureOf(compareFundsOutcomes(accepted, { kind: 'declined' })), null);
  assert.equal(fundsFailureOf(compareFundsOutcomes(accepted, { kind: 'declined' }), 'decline'), null);
  assert.match(fundsFailureOf(compareFundsOutcomes(accepted, { kind: 'declined' }), 'same') ?? '', /records "swift": "same"/);
  assert.match(fundsFailureOf(compareFundsOutcomes(accepted, accepted), 'decline') ?? '', /outcome is "same"/);
  assert.match(fundsFailureOf(compareFundsOutcomes(accepted, { kind: 'invalid' }), 'invalid') ?? '', /as not JSON/);
  assert.match(fundsFailureOf(compareFundsOutcomes(rejected, accepted), 'same') ?? '', /rejects/);
  assert.equal(fundsFailureOf(compareFundsOutcomes(rejected, { kind: 'invalid' }), 'invalid'), null);
  assert.match(fundsFailureOf(compareFundsOutcomes(rejected, { kind: 'invalid' }), 'decline') ?? '', /outcome is "invalid"/);
});

test('typeScriptFundsOutcome decodes bytes as fetch does', () => {
  const text = '{"fetchedAt":"2026-12-03T07:15:32Z","funds":[{"code":"A","name":"ÿ"}]}';
  const withBom = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(text)]);
  assert.equal(view(withBom).funds[0]!.name, 'ÿ');
  const invalid = new Uint8Array([...new TextEncoder().encode('{"fetchedAt":"2026-12-03","funds":[{"code":"A","name":"'), 0xff, ...new TextEncoder().encode('"}]}')]);
  assert.equal(view(invalid).funds[0]!.name, '�');
  assert.match((typeScriptFundsOutcome(new TextEncoder().encode('{')) as { reason: string }).reason, /SyntaxError/);
});

test('the trimmed live sample is accepted with a series for every fund', () => {
  const read = view(fixtureBytes(new URL('funds.trimmed.json', fixtures)));
  assert.equal(read.funds.length, 12);
  assert.ok(read.funds.every((fund) => Array.isArray(fund.priceHistory)));
});

test('every funds parity fixture is described in cases.json, with the outcomes it has', () => {
  const cases = JSON.parse(readFileSync(new URL('cases.json', parityFolder), 'utf8')) as Record<
    string,
    { typescript: 'accept' | 'reject'; swift?: FundsSwiftExpectation; about: string }
  >;
  const files = readdirSync(parityFolder).filter((name) => name.endsWith('.json') && name !== 'cases.json').sort();
  assert.deepEqual(Object.keys(cases).sort(), files);
  for (const file of files) {
    const expected = cases[file]!;
    assert.ok(expected.about.length > 0, `${file} needs an "about"`);
    assert.ok(file.startsWith(`${expected.typescript}-`), `${file} should start with "${expected.typescript}-"`);
    if (expected.typescript === 'accept') {
      assert.ok(expected.swift === 'same' || expected.swift === 'decline', `${file} needs "swift": "same" or "decline"`);
    } else {
      assert.ok(expected.swift === 'decline' || expected.swift === 'invalid', `${file} needs "swift": "decline" or "invalid"`);
    }
    const outcome = typeScriptFundsOutcome(fixtureBytes(new URL(file, parityFolder)));
    assert.equal(outcome.kind, expected.typescript === 'accept' ? 'accepted' : 'declined', `${file}: ${JSON.stringify(outcome).slice(0, 300)}`);
    // A file Swift calls invalid must be one JSON.parse refuses too.
    if (expected.swift === 'invalid') assert.match(outcome.kind === 'declined' ? outcome.reason : '', /^SyntaxError/, file);
  }
  const rejected = files.filter((file) => cases[file]!.typescript === 'reject');
  const accepted = files.filter((file) => cases[file]!.swift === 'same');
  assert.ok(rejected.length >= 8, `at least 8 rejected edge cases, got ${rejected.length}`);
  assert.ok(accepted.length >= 15, `at least 15 edge cases Swift reads the same, got ${accepted.length}`);
});
