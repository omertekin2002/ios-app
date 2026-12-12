import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  canonicalize,
  compareOutcomes,
  failureOf,
  firstDifference,
  isFailure,
  swiftOutcome,
  typeScriptOutcome,
} from './parity.ts';

const parityFolder = new URL('./fixtures/parity/', import.meta.url);

function fixtureBytes(url: URL): Uint8Array {
  return new Uint8Array(readFileSync(url));
}

test('canonicalize sorts keys, keeps -0 and writes numbers as JavaScript does', () => {
  assert.equal(canonicalize({ b: 1, a: [null, undefined, 'x'], c: { z: -0, y: 1e21, x: 0.1 } }), '{"a":[null,null,"x"],"b":1,"c":{"x":0.1,"y":1e+21,"z":-0}}');
  assert.throws(() => canonicalize({ a: Infinity }), /Non-finite/);
});

test('swiftOutcome reads Swift number forms back to the same doubles', () => {
  const outcome = swiftOutcome('{"b":4.0,"a":-0.0,"c":1e+16,"d":5e-324,"e":0.30000000000000004}');
  assert.deepEqual(outcome, { kind: 'accepted', canonical: '{"a":-0,"b":4,"c":10000000000000000,"d":5e-324,"e":0.30000000000000004}' });
  assert.deepEqual(swiftOutcome('DECLINED'), { kind: 'declined', reason: 'VadeMarketParser.parse returned nil' });
  assert.throws(() => swiftOutcome('ERROR cannot read x.json'), /neither JSON nor DECLINED/);
});

test('firstDifference names the first differing field', () => {
  const typescript = canonicalize({ markets: { USDTRY: { contracts: [{ ask: 2, bid: 1 }] } } });
  assert.equal(firstDifference(typescript, typescript), null);
  assert.deepEqual(firstDifference(typescript, canonicalize({ markets: { USDTRY: { contracts: [{ ask: 1, bid: 2 }] } } })), {
    path: 'markets.USDTRY.contracts[0].ask',
    typescript: '2',
    swift: '1',
  });
  assert.deepEqual(firstDifference(canonicalize({ a: 1 }), canonicalize({ a: 1, b: null })), {
    path: 'b',
    typescript: '(missing)',
    swift: 'null',
  });
  assert.deepEqual(firstDifference(canonicalize({ 'a.b': [0] }), canonicalize({ 'a.b': [-0] })), {
    path: '"a.b"[0]',
    typescript: '0',
    swift: '-0',
  });
});

test('compareOutcomes fails only on a mismatch or a Swift accept of a rejected file', () => {
  const accepted = { kind: 'accepted', canonical: '{"a":1}' } as const;
  const declined = { kind: 'declined', reason: 'no' } as const;
  assert.equal(compareOutcomes(accepted, accepted).kind, 'same');
  assert.equal(compareOutcomes(declined, declined).kind, 'both-declined');
  assert.equal(compareOutcomes(accepted, declined).kind, 'swift-only-decline');
  assert.equal(isFailure(compareOutcomes(accepted, declined)), false);
  assert.equal(isFailure(compareOutcomes(declined, accepted)), true);
  assert.equal(isFailure(compareOutcomes(accepted, { kind: 'accepted', canonical: '{"a":2}' })), true);
});

test('a Swift outcome other than the recorded one fails', () => {
  const accepted = { kind: 'accepted', canonical: '{"a":1}' } as const;
  const declined = { kind: 'declined', reason: 'no' } as const;
  const swiftOnlyDecline = compareOutcomes(accepted, declined);
  const same = compareOutcomes(accepted, accepted);
  assert.equal(isFailure(swiftOnlyDecline, 'decline'), false);
  assert.match(failureOf(swiftOnlyDecline, 'same') ?? '', /expected to read/);
  assert.equal(isFailure(same, 'same'), false);
  assert.match(failureOf(same, 'decline') ?? '', /set "swift": "same"/);
  assert.match(failureOf(compareOutcomes(declined, accepted), 'decline') ?? '', /rejects/);
});

test('typeScriptOutcome decodes bytes as fetch does', () => {
  const text = '{"schema_version":3}';
  const withBom = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(text)]);
  const outcome = typeScriptOutcome(withBom);
  assert.equal(outcome.kind, 'declined');
  assert.match(outcome.kind === 'declined' ? outcome.reason : '', /UnsupportedSchemaError/);
  assert.match((typeScriptOutcome(new TextEncoder().encode('{')) as { reason: string }).reason, /SyntaxError/);
});

test('the bundled fixture is accepted', () => {
  assert.equal(typeScriptOutcome(fixtureBytes(new URL('./fixtures/market.v4.json', import.meta.url))).kind, 'accepted');
});

test('every parity fixture is described in cases.json, with the TypeScript outcome it has', () => {
  const cases = JSON.parse(readFileSync(new URL('cases.json', parityFolder), 'utf8')) as Record<
    string,
    { typescript: 'accept' | 'reject'; swift?: 'same' | 'decline'; about: string }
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
      assert.equal(expected.swift, undefined, `${file}: Swift must always decline a rejected file, so it takes no "swift"`);
    }
    const outcome = typeScriptOutcome(fixtureBytes(new URL(file, parityFolder)));
    assert.equal(outcome.kind, expected.typescript === 'accept' ? 'accepted' : 'declined', `${file}: ${JSON.stringify(outcome).slice(0, 300)}`);
  }
  const rejected = files.filter((file) => cases[file]!.typescript === 'reject');
  assert.ok(rejected.length >= 8, `at least 8 rejected edge cases, got ${rejected.length}`);
});
