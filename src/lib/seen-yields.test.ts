import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import type { SeenMarket } from '../data/market/seen-yields.ts';
import type { Contract } from '../data/market/schema.ts';
import { formatPercent } from './format.ts';
import { earlierYieldOf, earlierYieldsOf, earlierYieldText } from './seen-yields.ts';
import { DEFAULT_SEPARATORS, setNumberSeparators } from './separators.ts';

type YieldContract = Pick<Contract, 'symbol' | 'annualizedYieldPercent'>;

const Z26: YieldContract = { symbol: 'USDTRYZ2026', annualizedYieldPercent: 35.43543236628539 };
const F27: YieldContract = { symbol: 'USDTRYF2027', annualizedYieldPercent: 33.1 };

const baseline: SeenMarket = {
  generatedAt: '2026-12-01T18:10:00+03:00',
  yields: { USDTRYZ2026: 35.12, USDTRYF2027: 33.1 },
};

test('shows the earlier published yield when it reads differently from the current one', () => {
  assert.equal(earlierYieldOf(baseline, Z26), 35.12);
  assert.equal(earlierYieldText(35.12), 'was 35.12% / yr');
});

test('shows nothing when the two yields read the same', () => {
  assert.equal(earlierYieldOf(baseline, F27), null);
  // Two different floats that format equally mark nothing: the text is compared, not the numbers.
  const noise: SeenMarket = { generatedAt: baseline.generatedAt, yields: { USDTRYZ2026: 35.435432366285 } };
  assert.notEqual(noise.yields['USDTRYZ2026'], Z26.annualizedYieldPercent);
  assert.equal(earlierYieldOf(noise, Z26), null);
  const rounded: SeenMarket = { generatedAt: baseline.generatedAt, yields: { USDTRYZ2026: 35.4449 } };
  assert.equal(earlierYieldOf(rounded, Z26), null);
  // One hundredth apart once rounded: marked.
  const moved: SeenMarket = { generatedAt: baseline.generatedAt, yields: { USDTRYZ2026: 35.4451 } };
  assert.equal(earlierYieldOf(moved, Z26), 35.4451);
});

test('shows nothing with a missing value on either side', () => {
  // No current yield.
  assert.equal(earlierYieldOf(baseline, { ...Z26, annualizedYieldPercent: null }), null);
  assert.equal(earlierYieldOf(baseline, { ...Z26, annualizedYieldPercent: Number.NaN }), null);
  // A contract the baseline doesn't list (newly listed), or no baseline at all.
  assert.equal(earlierYieldOf(baseline, { symbol: 'USDTRYG2027', annualizedYieldPercent: 30 }), null);
  assert.equal(earlierYieldOf(null, Z26), null);
  assert.equal(earlierYieldOf(undefined, Z26), null);
  // A symbol that only names an inherited property is not in the baseline.
  assert.equal(earlierYieldOf(baseline, { symbol: 'toString', annualizedYieldPercent: 30 }), null);
  assert.equal(earlierYieldOf(baseline, { symbol: 'constructor', annualizedYieldPercent: 30 }), null);
});

test('a published -0 reads the same as -0, and differently from 0', () => {
  const zero: SeenMarket = { generatedAt: baseline.generatedAt, yields: { Z: -0 } };
  assert.equal(earlierYieldOf(zero, { symbol: 'Z', annualizedYieldPercent: -0 }), null);
  assert.ok(Object.is(earlierYieldOf(zero, { symbol: 'Z', annualizedYieldPercent: 0 }), -0));
});

test('uses the formatter it is given, as the device writes the yields', () => {
  const oneDigit = (value: number) => formatPercent(value, 1);
  // 35.44 and 35.12 read differently with two digits, and 35.4 and 35.1 with one.
  assert.equal(earlierYieldOf(baseline, Z26, oneDigit), 35.12);
  const close: SeenMarket = { generatedAt: baseline.generatedAt, yields: { USDTRYZ2026: 35.41 } };
  assert.equal(earlierYieldOf(close, Z26), 35.41);
  assert.equal(earlierYieldOf(close, Z26, oneDigit), null);
  assert.equal(earlierYieldText(35.12, oneDigit), 'was 35.1% / yr');
  // The device's separators.
  setNumberSeparators({ decimal: ',', grouping: '.' });
  try {
    assert.equal(earlierYieldText(35.12), 'was 35,12% / yr');
    assert.equal(earlierYieldOf(baseline, Z26), 35.12);
  } finally {
    setNumberSeparators(DEFAULT_SEPARATORS);
  }
});

test('lists the earlier yield of each contract that shows one', () => {
  const G27: YieldContract = { symbol: 'USDTRYG2027', annualizedYieldPercent: 30 };
  const earlier = earlierYieldsOf(baseline, [Z26, F27, G27, { ...Z26, symbol: 'X', annualizedYieldPercent: null }]);
  assert.deepEqual([...earlier], [['USDTRYZ2026', 35.12]]);
  assert.equal(earlierYieldsOf(null, [Z26, F27]).size, 0);
});

test('never subtracts one value from another', () => {
  const source = readFileSync(new URL('./seen-yields.ts', import.meta.url), 'utf8')
    // Comments and strings (import paths, the row's text) aren't arithmetic.
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '')
    .replace(/'[^'\n]*'|`[^`]*`/g, "''");
  assert.doesNotMatch(source, /[\w)\]]\s*-\s*[\w(]/);
  assert.doesNotMatch(source, /-=/);
  assert.doesNotMatch(source, /Math\.abs/);
});
