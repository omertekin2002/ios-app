/**
 * The iOS app hands `parseMarketSnapshot`'s fields to JavaScript from Swift twice over in
 * `modules/vade-native/ios/VadeMarketParser.swift`: as JavaScript objects (`MarketObjects.snapshot`,
 * the path the app takes) and as dictionaries (`MarketObjects.snapshotDictionary`, which the macOS
 * parity check runs against `parseMarketSnapshot`). Swift can't run here, so this test reads the
 * source and checks, for each object (snapshot, market, spot, spot trend, spot pace window, contract),
 * that both builders set the
 * same fields from the same values, each from the parsed value of the same name, and that they name
 * exactly the fields the TypeScript reader returns on that object. The nested spot trend and its windows
 * are set from builders rather than parsed values, so a last test checks that both builders attach
 * them from the parsed `market.spotTrend` and `trend.windows`.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import type { NativeMarketSnapshot } from '../../../modules/vade-native/src/VadeNative.types.ts';
import { parseMarketSnapshot, type MarketSnapshot } from './schema.ts';

/** `true` only when `A` and `B` are assignable both ways. */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
// Checked by `tsc`: the native module's snapshot type names exactly the reader's fields, so a field
// added to one (e.g. `spotTrend`) without the other fails the type check.
const nativeTypeMatchesReader: Same<NativeMarketSnapshot, MarketSnapshot> = true;
void nativeTypeMatchesReader;

const source = readFileSync(new URL('../../../modules/vade-native/ios/VadeMarketParser.swift', import.meta.url), 'utf8');

/** The source after `start` and before the next `end`. */
function between(start: string, end: string): string {
  const from = source.indexOf(start);
  assert.notEqual(from, -1, `VadeMarketParser.swift has no ${start}`);
  const to = source.indexOf(end, from + start.length);
  assert.notEqual(to, -1, `VadeMarketParser.swift has no ${end} after ${start}`);
  return source.slice(from + start.length, to);
}

const VALUE = String.raw`((?:snapshot|market|contract|trend|window|VadeMarketParser)(?:\.\w+)+)`;

type Builder = {
  /** Every field name set. */
  keys: string[];
  /** `field=value` for each field set from a parsed value. */
  leaves: string[];
};

function sorted(values: Iterable<string>): string[] {
  return [...new Set(values)].sort();
}

/** A dictionary literal's fields: `"field": value,` or `"field": orNull(value),`. */
function dictionary(text: string, extraKeys: string[] = []): Builder {
  return {
    keys: sorted([...[...text.matchAll(/^\s*"(\w+)":/gm)].map((match) => match[1]!), ...extraKeys]),
    leaves: sorted(
      [...text.matchAll(new RegExp(String.raw`^\s*"(\w+)": (?:orNull\()?${VALUE}\)?,`, 'gm'))].map(
        (match) => `${match[1]}=${match[2]}`,
      ),
    ),
  };
}

/** A JavaScript object's fields: `<receiver>.setProperty("field", …)`. */
function javaScriptObject(text: string, receiver: string): Builder {
  return {
    keys: sorted([...text.matchAll(new RegExp(String.raw`\b${receiver}\.setProperty\("(\w+)"`, 'g'))].map((match) => match[1]!)),
    leaves: sorted(
      [...text.matchAll(new RegExp(String.raw`\b${receiver}\.setProperty\("(\w+)", value: ${VALUE}\)`, 'g'))].map(
        (match) => `${match[1]}=${match[2]}`,
      ),
    ),
  };
}

// The dictionaries: the market literal holds the spot trend's, the spot literal and the contracts'
// `map`; the spot trend and its windows have their own functions after it.
const TREND_DICTIONARY = 'private static func spotTrendDictionary(';
const WINDOW_DICTIONARY = 'private static func spotPaceWindowDictionary(';
const dictionaries = {
  snapshot: dictionary(between('static func snapshotDictionary(', 'static func marketDictionary(')),
  market: dictionary(between('static func marketDictionary(', '"last": market.spot.last'), ['contracts']),
  spot: dictionary(between('"spot": [', '] as [String: Any]')),
  contract: dictionary(between('"contracts": market.contracts.map', TREND_DICTIONARY)),
  spotTrend: dictionary(between(TREND_DICTIONARY, WINDOW_DICTIONARY)),
  spotPaceWindow: dictionary(between(WINDOW_DICTIONARY, '#if canImport(ExpoModulesCore)')),
};

const SNAPSHOT_OBJECT = 'static func snapshot(_ snapshot: NativeMarketSnapshotValue, in runtime';
const MARKET_OBJECT = 'private static func market(_ market: NativeMarketValue, in runtime';
const CONTRACT_OBJECT = 'private static func contract(_ contract: NativeMarketContractValue, in runtime';
const TREND_OBJECT = 'private static func spotTrend(_ trend: NativeMarketSpotTrendValue, in runtime';
const WINDOW_OBJECT = 'private static func spotPaceWindow(_ window: NativeMarketSpotPaceWindowValue, in runtime';
const marketBuilder = between(MARKET_OBJECT, CONTRACT_OBJECT);
const objects = {
  snapshot: javaScriptObject(between(SNAPSHOT_OBJECT, MARKET_OBJECT), 'object'),
  market: javaScriptObject(marketBuilder, 'object'),
  spot: javaScriptObject(marketBuilder, 'spot'),
  contract: javaScriptObject(between(CONTRACT_OBJECT, TREND_OBJECT), 'object'),
  spotTrend: javaScriptObject(between(TREND_OBJECT, WINDOW_OBJECT), 'object'),
  spotPaceWindow: javaScriptObject(between(WINDOW_OBJECT, '/// `CachedMarketSnapshot`'), 'object'),
};

const snapshot = parseMarketSnapshot(JSON.parse(readFileSync(new URL('./fixtures/market.v4.json', import.meta.url), 'utf8')));
const market = Object.values(snapshot.markets)[0]!;
const trend = market.spotTrend;
assert.ok(trend !== null && trend.windows.length > 0, `the fixture's first market (${market.key}) publishes a spot trend with windows`);
const typescript = {
  snapshot: sorted(Object.keys(snapshot)),
  market: sorted(Object.keys(market)),
  spot: sorted(Object.keys(market.spot)),
  contract: sorted(Object.keys(market.contracts[0]!)),
  spotTrend: sorted(Object.keys(trend)),
  spotPaceWindow: sorted(Object.keys(trend.windows[0]!)),
};

const names = ['snapshot', 'market', 'spot', 'contract', 'spotTrend', 'spotPaceWindow'] as const;

test('each JavaScript object and its dictionary set the same fields from the same values', () => {
  for (const name of names) {
    assert.ok(dictionaries[name].leaves.length >= 3, `found only ${dictionaries[name].leaves.length} ${name} dictionary fields`);
    assert.deepEqual(objects[name].leaves, dictionaries[name].leaves, `${name}: field values`);
    assert.deepEqual(objects[name].keys, dictionaries[name].keys, `${name}: field names`);
  }
});

test('each field comes from the parsed value of the same name', () => {
  for (const name of names) {
    for (const leaf of dictionaries[name].leaves) {
      const [key, value] = leaf.split('=') as [string, string];
      const parsed = value.split('.').pop();
      assert.equal(parsed, key === 'schemaVersion' ? 'supportedSchemaVersion' : key, `${name}.${key} is set from ${value}`);
    }
  }
});

test('the Swift builders name exactly the fields parseMarketSnapshot returns on each object', () => {
  for (const name of names) {
    assert.deepEqual(dictionaries[name].keys, typescript[name], `${name}: fields`);
  }
});

/** Whether `text` has every line of `lines` (trimmed), in order, with any lines between them. */
function hasLinesInOrder(text: string, lines: string[]): boolean {
  const body = text.split('\n').map((line) => line.trim());
  let at = 0;
  for (const line of lines) {
    const found = body.indexOf(line, at);
    if (found === -1) return false;
    at = found + 1;
  }
  return true;
}

test('both builders attach the spot trend and its windows from the parsed values', () => {
  const marketDictionary = between('static func marketDictionary(', '"last": market.spot.last');
  assert.ok(
    marketDictionary.includes('"spotTrend": market.spotTrend.map { spotTrendDictionary($0) as Any } ?? NSNull(),'),
    'marketDictionary sets "spotTrend" from market.spotTrend through spotTrendDictionary',
  );
  assert.ok(
    between(TREND_DICTIONARY, WINDOW_DICTIONARY).includes('"windows": trend.windows.map { spotPaceWindowDictionary($0) },'),
    'spotTrendDictionary sets "windows" from trend.windows through spotPaceWindowDictionary',
  );
  assert.ok(
    hasLinesInOrder(marketBuilder, [
      'if let trend = market.spotTrend {',
      'object.setProperty("spotTrend", Self.spotTrend(trend, in: runtime))',
      '} else {',
      'object.setProperty("spotTrend", value: JavaScriptValue.null())',
      '}',
    ]),
    'the market object sets "spotTrend" from market.spotTrend, or null without one',
  );
  assert.ok(
    hasLinesInOrder(between(TREND_OBJECT, WINDOW_OBJECT), [
      'let windows = runtime.createArray(length: trend.windows.count)',
      'for (index, window) in trend.windows.enumerated() {',
      'windows[index] = Self.spotPaceWindow(window, in: runtime).takeValue()',
      '}',
      'object.setProperty("windows", value: windows.takeValue())',
    ]),
    'the spot trend object sets "windows" to an array of every parsed window',
  );
});
