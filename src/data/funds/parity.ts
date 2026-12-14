/**
 * The TypeScript half of the funds archive parity check (`scripts/check-native-parity.ts`): what
 * the app's JavaScript reader makes of a `funds.json`, in the shape the Swift harness
 * (`modules/vade-native/parity/Funds.swift`) prints for the iOS funds archive, and how the two
 * outcomes compare.
 *
 * The shape: `fetchedAt`, `skipped`, `priceDates` (the dates the series are dated by, or `null`),
 * and per fund in file order its `code`, `name`, `umbrella`, `risk`, `size`, `returns`,
 * `latestPrice`, `priceHistory` (`null` when it has none) and `lookup` (the position
 * {@link fundByCode} finds for its code); then `orders`: each horizon's {@link sortFundsBy} order
 * and the order by code (UTF-8 bytes, then file order), each fund written as `<code>@<position>`.
 * A missing value is `null` on both sides, never `0`.
 *
 * Pure module: no React Native imports, so `node --test` can run it directly.
 */

import { fundByCode, RETURN_HORIZONS, sortFundsBy } from '../../lib/funds.ts';
import { canonicalize, firstDifference, type Difference, type ReaderOutcome } from '../market/parity.ts';
import { parseFundsSnapshot, seriesDatesOf, type Fund, type FundsSnapshot } from './schema.ts';

/** The line the Swift harness prints when the builder hands a file to JavaScript (`.unsupported`). */
export const DECLINED = 'DECLINED';
/** The line the Swift harness prints when the builder reports a file as not JSON (`.invalidJSON`). */
export const INVALID = 'INVALID';

function compareBytes(a: Uint8Array, b: Uint8Array): number {
  const shared = Math.min(a.length, b.length);
  for (let i = 0; i < shared; i++) if (a[i] !== b[i]) return (a[i] as number) - (b[i] as number);
  return a.length - b.length;
}

/** Positions in `funds` ordered by code's UTF-8 bytes, then by position: the archive's lookup order. */
export function codeOrderOf(funds: readonly Fund[]): number[] {
  const encoder = new TextEncoder();
  const codes = funds.map((fund) => encoder.encode(fund.code));
  return funds.map((_, at) => at).sort((a, b) => compareBytes(codes[a]!, codes[b]!) || a - b);
}

/** A snapshot in the shape the Swift harness prints for an archive. */
export function fundsParityView(snapshot: FundsSnapshot, priceDates: readonly string[] | null): unknown {
  const positions = new Map<Fund, number>();
  snapshot.funds.forEach((fund, at) => positions.set(fund, at));
  const entry = (fund: Fund): string => `${fund.code}@${positions.get(fund)}`;
  const orders: Record<string, string[]> = {};
  for (const { key } of RETURN_HORIZONS) orders[key] = sortFundsBy(snapshot.funds, key).map(entry);
  orders.code = codeOrderOf(snapshot.funds).map((at) => entry(snapshot.funds[at]!));
  return {
    fetchedAt: snapshot.fetchedAt,
    skipped: snapshot.skipped,
    priceDates,
    funds: snapshot.funds.map((fund) => {
      const found = fundByCode(snapshot, fund.code);
      return {
        code: fund.code,
        name: fund.name,
        umbrella: fund.umbrella,
        risk: fund.risk,
        size: fund.size,
        returns: { ...fund.returns },
        latestPrice: fund.latestPrice,
        priceHistory: fund.priceHistory.length === 0 ? null : fund.priceHistory,
        lookup: found === null ? null : positions.get(found),
      };
    }),
    orders,
  };
}

/**
 * What the app's JavaScript reader makes of a file's bytes: decoded as `fetch`'s `text()` does
 * (UTF-8, byte order mark dropped, invalid bytes replaced by U+FFFD), `JSON.parse`d, then read by
 * `parseFundsSnapshot`. Any throw is a decline.
 */
export function typeScriptFundsOutcome(bytes: Uint8Array): ReaderOutcome {
  let json: unknown;
  let snapshot: FundsSnapshot;
  try {
    json = JSON.parse(new TextDecoder('utf-8').decode(bytes));
    snapshot = parseFundsSnapshot(json);
  } catch (error) {
    return { kind: 'declined', reason: error instanceof Error ? `${error.name}: ${error.message}` : String(error) };
  }
  // Outside the `try`: a snapshot the canonical form can't write is a bug here, not a decline.
  return { kind: 'accepted', canonical: canonicalize(fundsParityView(snapshot, seriesDatesOf(json))) };
}

/** What the Swift harness printed for one file. */
export type SwiftFundsOutcome =
  | { kind: 'accepted'; canonical: string }
  | { kind: 'declined' }
  | { kind: 'invalid' };

/**
 * The Swift harness's line for one input: `DECLINED`, `INVALID`, or the JSON it wrote, in the
 * canonical form (Swift's shortest round-trip numbers parse back to the same doubles).
 *
 * @throws {Error} when the line is none of these, e.g. the harness's `ERROR <reason>`.
 */
export function swiftFundsOutcome(line: string): SwiftFundsOutcome {
  if (line === DECLINED) return { kind: 'declined' };
  if (line === INVALID) return { kind: 'invalid' };
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    throw new Error(`The Swift funds harness printed neither JSON, ${DECLINED} nor ${INVALID}: ${line}`);
  }
  return { kind: 'accepted', canonical: canonicalize(value) };
}

/** What Swift does with a file, as `cases.json` records it. */
export type FundsSwiftExpectation = 'same' | 'decline' | 'invalid';

export type FundsParityResult =
  /** Both readers accepted the file and read the same funds, in the same orders. */
  | { kind: 'same' }
  /** Both accepted it with different values; `where` is `path` with the fund's code added. */
  | { kind: 'mismatch'; difference: Difference; where: string }
  /** JavaScript reads it but Swift hands it over: allowed (the app falls back to JavaScript). */
  | { kind: 'swift-only-decline' }
  /** JavaScript reads it but Swift calls it not JSON: the app would show an error instead of the funds. */
  | { kind: 'swift-invalid-accepted' }
  /** The TypeScript reader rejects it and Swift writes no archive. */
  | { kind: 'both-refuse'; swift: 'decline' | 'invalid'; reason: string }
  /** Swift wrote an archive from a file the app's reader rejects: the app would show data it should refuse. */
  | { kind: 'swift-accepts-rejected'; reason: string };

/** `funds[3].returns."1y"` as `funds[3] (AAL).returns."1y"`, naming the fund the TypeScript reader has there. */
function withFundCode(path: string, typescript: string): string {
  const match = /^funds\[(\d+)\]/.exec(path);
  if (match === null) return path;
  const funds = (JSON.parse(typescript) as { funds?: { code?: unknown }[] }).funds;
  const code = funds?.[Number(match[1])]?.code;
  return typeof code === 'string' ? `${match[0]} (${code})${path.slice(match[0].length)}` : path;
}

export function compareFundsOutcomes(typescript: ReaderOutcome, swift: SwiftFundsOutcome): FundsParityResult {
  if (typescript.kind === 'declined') {
    return swift.kind === 'accepted'
      ? { kind: 'swift-accepts-rejected', reason: typescript.reason }
      : { kind: 'both-refuse', swift: swift.kind === 'declined' ? 'decline' : 'invalid', reason: typescript.reason };
  }
  if (swift.kind === 'declined') return { kind: 'swift-only-decline' };
  if (swift.kind === 'invalid') return { kind: 'swift-invalid-accepted' };
  const difference = firstDifference(typescript.canonical, swift.canonical);
  return difference ? { kind: 'mismatch', difference, where: withFundCode(difference.path, typescript.canonical) } : { kind: 'same' };
}

/** What Swift did with the file, in `cases.json`'s terms. */
export function swiftOutcomeOf(result: FundsParityResult): FundsSwiftExpectation {
  switch (result.kind) {
    case 'same':
    case 'mismatch':
    case 'swift-accepts-rejected':
      return 'same';
    case 'swift-only-decline':
      return 'decline';
    case 'swift-invalid-accepted':
      return 'invalid';
    case 'both-refuse':
      return result.swift;
  }
}

/**
 * Why a result fails the check, or `null` when it passes. Swift may decline a file JavaScript reads
 * (the app then reads it in JavaScript), but never call it invalid, and never write an archive from
 * a file JavaScript rejects; and its outcome must be the one `cases.json` records, so a builder
 * change that starts declining the files that test its accept path fails instead of testing nothing.
 */
export function fundsFailureOf(result: FundsParityResult, expected?: FundsSwiftExpectation): string | null {
  if (result.kind === 'swift-accepts-rejected') return 'Swift writes an archive from a file the TypeScript reader rejects';
  if (result.kind === 'mismatch') return `the archive differs at ${result.where}`;
  if (result.kind === 'swift-invalid-accepted') {
    return 'Swift reports a file the TypeScript reader accepts as not JSON, so the app would show an error';
  }
  const actual = swiftOutcomeOf(result);
  if (expected !== undefined && actual !== expected) {
    return `Swift's outcome is "${actual}" but cases.json records "swift": "${expected}"`;
  }
  return null;
}
