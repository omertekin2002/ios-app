/**
 * The iOS app hands `parseMarketSnapshot`'s fields to JavaScript from Swift twice over in
 * `modules/vade-native/ios/VadeMarketParser.swift`: as JavaScript objects (`MarketObjects.snapshot`,
 * the path the app takes) and as dictionaries (`MarketObjects.snapshotDictionary`, which the macOS
 * parity check runs against `parseMarketSnapshot`). Swift can't run here, so this test reads the
 * source and checks that both builders set the same fields from the same values, each field from
 * the parsed value of the same name, and that together they name exactly the fields the
 * TypeScript reader returns.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { parseMarketSnapshot } from './schema.ts';

const source = readFileSync(new URL('../../../modules/vade-native/ios/VadeMarketParser.swift', import.meta.url), 'utf8');

function between(start: string, end: string): string {
  const from = source.indexOf(start);
  assert.notEqual(from, -1, `VadeMarketParser.swift has no ${start}`);
  const to = source.indexOf(end, from);
  assert.notEqual(to, -1, `VadeMarketParser.swift has no ${end} after ${start}`);
  return source.slice(from, to);
}

const dictionaries = between('enum MarketObjects {', '#if canImport(ExpoModulesCore)');
const objects = between('extension MarketObjects {', '/// `CachedMarketSnapshot`');

const VALUE = String.raw`((?:snapshot|market|contract|VadeMarketParser)(?:\.\w+)+)`;

/** `key=value` for each field set from a parsed value. */
function leafFields(text: string, pattern: RegExp): string[] {
  return [...text.matchAll(pattern)].map((match) => `${match[1]}=${match[2]}`).sort();
}

function allKeys(text: string, pattern: RegExp): string[] {
  return [...new Set([...text.matchAll(pattern)].map((match) => match[1]!))].sort();
}

const dictionaryLeaves = leafFields(dictionaries, new RegExp(String.raw`"(\w+)": (?:orNull\()?${VALUE}\)?,`, 'g'));
const objectLeaves = leafFields(objects, new RegExp(String.raw`setProperty\("(\w+)", value: ${VALUE}\)`, 'g'));

test('the JavaScript objects and the dictionaries set the same fields from the same values', () => {
  assert.ok(dictionaryLeaves.length >= 25, `found only ${dictionaryLeaves.length} dictionary fields`);
  assert.deepEqual(objectLeaves, dictionaryLeaves);
  assert.deepEqual(allKeys(objects, /setProperty\("(\w+)"/g), allKeys(dictionaries, /^\s*"(\w+)":/gm));
});

test('each field comes from the parsed value of the same name', () => {
  for (const leaf of dictionaryLeaves) {
    const [key, value] = leaf.split('=') as [string, string];
    const name = value.split('.').pop();
    assert.equal(name, key === 'schemaVersion' ? 'supportedSchemaVersion' : key, `${key} is set from ${value}`);
  }
});

test('the Swift builders name exactly the fields parseMarketSnapshot returns', () => {
  const snapshot = parseMarketSnapshot(
    JSON.parse(readFileSync(new URL('./fixtures/market.v4.json', import.meta.url), 'utf8')),
  );
  const market = Object.values(snapshot.markets)[0]!;
  const typescriptKeys = new Set([
    ...Object.keys(snapshot),
    ...Object.keys(market),
    ...Object.keys(market.spot),
    ...Object.keys(market.contracts[0]!),
  ]);
  assert.deepEqual(allKeys(dictionaries, /^\s*"(\w+)":/gm), [...typescriptKeys].sort());
});
