/**
 * The TypeScript half of the market parser parity check (`scripts/check-native-parity.ts`): the
 * canonical form both readers' results are compared in, and the first difference between two
 * results, named by its path.
 *
 * Pure module: no React Native imports, so `node --test` can run it directly.
 */

import { parseMarketSnapshot } from './schema.ts';

/** What one reader made of one input: the snapshot in canonical form, or a decline. */
export type ReaderOutcome =
  | { kind: 'accepted'; canonical: string }
  | { kind: 'declined'; reason: string };

/** The line the Swift harness prints for an input its parser hands to JavaScript. */
export const DECLINED = 'DECLINED';

/**
 * A JSON value written with sorted keys (in JavaScript's default string order), numbers as
 * JavaScript prints them (`-0` kept as `-0`), and `null` for `null` or `undefined`.
 */
export function canonicalize(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`Non-finite number ${value} in a snapshot`);
    return Object.is(value, -0) ? '-0' : String(value);
  }
  if (typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`;
  if (typeof value === 'object') {
    const object = value as Record<string, unknown>;
    const keys = Object.keys(object).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalize(object[key])}`).join(',')}}`;
  }
  throw new Error(`Unexpected ${typeof value} in a snapshot`);
}

/**
 * What the app's JavaScript reader makes of a file's bytes: decoded as `fetch`'s `text()` does
 * (UTF-8, byte order mark dropped, invalid bytes replaced by U+FFFD), `JSON.parse`d, then read by
 * `parseMarketSnapshot`. Any throw is a decline.
 */
export function typeScriptOutcome(bytes: Uint8Array): ReaderOutcome {
  let snapshot: unknown;
  try {
    snapshot = parseMarketSnapshot(JSON.parse(new TextDecoder('utf-8').decode(bytes)));
  } catch (error) {
    return { kind: 'declined', reason: error instanceof Error ? `${error.name}: ${error.message}` : String(error) };
  }
  // Outside the `try`: a snapshot the canonical form can't write is a bug here, not a decline.
  return { kind: 'accepted', canonical: canonicalize(snapshot) };
}

/**
 * The Swift harness's line for one input, in the same canonical form: `DECLINED`, or the JSON it
 * wrote (Swift's shortest round-trip numbers parse back to the same doubles).
 *
 * @throws {Error} when the line is neither, e.g. the harness's `ERROR <reason>`.
 */
export function swiftOutcome(line: string): ReaderOutcome {
  if (line === DECLINED) return { kind: 'declined', reason: 'VadeMarketParser.parse returned nil' };
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    throw new Error(`The Swift harness printed neither JSON nor ${DECLINED}: ${line}`);
  }
  return { kind: 'accepted', canonical: canonicalize(value) };
}

export type Difference = {
  /** Path of the first differing value, e.g. `markets.USDTRY.contracts[3].bid`; `$` for the root. */
  path: string;
  typescript: string;
  swift: string;
};

function describeValue(value: unknown): string {
  return value === undefined ? '(missing)' : canonicalize(value);
}

function childPath(path: string, key: string | number): string {
  if (typeof key === 'number') return `${path === '' ? '$' : path}[${key}]`;
  const name = /^[A-Za-z_$][\w$]*$/.test(key) ? key : JSON.stringify(key);
  return path === '' ? name : `${path}.${name}`;
}

/**
 * The first place two canonical snapshots differ, walking keys in sorted order; `null` when they
 * are the same.
 */
export function firstDifference(typescript: string, swift: string): Difference | null {
  if (typescript === swift) return null;
  const found = walk(JSON.parse(typescript), JSON.parse(swift), '');
  // Equal trees but different text can't happen with one canonical writer; report the root if so.
  return found ?? { path: '$', typescript, swift };
}

function walk(a: unknown, b: unknown, path: string): Difference | null {
  const here = (): Difference => ({ path: path || '$', typescript: describeValue(a), swift: describeValue(b) });
  const aIsObject = typeof a === 'object' && a !== null;
  const bIsObject = typeof b === 'object' && b !== null;
  if (!aIsObject || !bIsObject || Array.isArray(a) !== Array.isArray(b)) {
    return Object.is(a, b) ? null : here();
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
      const found = walk(a[index], b[index], childPath(path, index));
      if (found) return found;
    }
    return null;
  }
  const objectA = a as Record<string, unknown>;
  const objectB = b as Record<string, unknown>;
  const keys = [...new Set([...Object.keys(objectA), ...Object.keys(objectB)])].sort();
  for (const key of keys) {
    const has = (object: Record<string, unknown>) => Object.prototype.hasOwnProperty.call(object, key);
    const found = walk(has(objectA) ? objectA[key] : undefined, has(objectB) ? objectB[key] : undefined, childPath(path, key));
    if (found) return found;
  }
  return null;
}

export type ParityResult =
  /** Both readers accepted the input and returned the same snapshot. */
  | { kind: 'same' }
  /** Both declined it. */
  | { kind: 'both-declined'; reason: string }
  /** JavaScript accepts it but Swift hands it over: allowed (the app falls back to JavaScript). */
  | { kind: 'swift-only-decline'; reason: string }
  /** Swift accepted an input the app's reader rejects: the app would show data it should refuse. */
  | { kind: 'swift-accepts-rejected'; reason: string }
  /** Both accepted it with different values. */
  | { kind: 'mismatch'; difference: Difference };

export function compareOutcomes(typescript: ReaderOutcome, swift: ReaderOutcome): ParityResult {
  if (typescript.kind === 'declined') {
    return swift.kind === 'declined'
      ? { kind: 'both-declined', reason: typescript.reason }
      : { kind: 'swift-accepts-rejected', reason: typescript.reason };
  }
  if (swift.kind === 'declined') return { kind: 'swift-only-decline', reason: swift.reason };
  const difference = firstDifference(typescript.canonical, swift.canonical);
  return difference ? { kind: 'mismatch', difference } : { kind: 'same' };
}

/**
 * What Swift is expected to do with a file the TypeScript reader accepts (`cases.json`'s `swift`):
 * return the same snapshot, or decline it.
 */
export type SwiftExpectation = 'same' | 'decline';

/**
 * Why a result fails the check, or `null` when it passes. A Swift-only decline is allowed in the
 * app, but a file recorded as `same` must stay `same`, so a parser change that starts declining
 * the files that test its accept path fails instead of silently testing nothing; a recorded
 * decline that Swift now reads fails too, until `cases.json` says so.
 */
export function failureOf(result: ParityResult, expected?: SwiftExpectation): string | null {
  if (result.kind === 'swift-accepts-rejected') return 'Swift accepts a file the TypeScript reader rejects';
  if (result.kind === 'mismatch') return `the snapshots differ at ${result.difference.path}`;
  if (expected === 'same' && result.kind === 'swift-only-decline') {
    return 'Swift declines a file it is expected to read (cases.json says "swift": "same")';
  }
  if (expected === 'decline' && result.kind === 'same') {
    return 'Swift now reads a file recorded as a decline: set "swift": "same" in cases.json';
  }
  return null;
}

/** Whether a result fails the check. */
export function isFailure(result: ParityResult, expected?: SwiftExpectation): boolean {
  return failureOf(result, expected) !== null;
}
