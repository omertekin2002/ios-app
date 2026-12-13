/**
 * The contracts' annual yields as the board last showed them, remembered on the device, one entry
 * per market key: the file's `generated_at` and each contract's published `annualizedYieldPercent`,
 * by symbol, exactly as published. Contracts with no published yield are left out.
 *
 * The board reads an entry once per visit, as that visit's baseline, so a row can show the earlier
 * published yield when the one it shows now differs (`lib/seen-yields.ts`). Nothing here, or there,
 * computes a difference.
 *
 * Storage is injected (the app's store, a Map in tests). Reading never throws: a value that is
 * missing, corrupt, unreadable or of the wrong shape reads as nothing seen, and a market entry of
 * the wrong shape reads as that market not seen. Writing never throws either: a refused write
 * returns `false`, and nothing on screen changes.
 *
 * Pure module: no React Native imports, so `node --test` can run it directly.
 */

import type { KeyValueStorage } from './cache.ts';
import type { Market } from './schema.ts';

/** Versioned, so a later change to the entry's shape can use a new key instead of misreading. */
export const SEEN_YIELDS_KEY = 'vade.board.seen.v1';

/** One market's yields as last shown on the board. */
export type SeenMarket = {
  /** The `generated_at` of the file they were shown from. */
  generatedAt: string;
  /** Each contract's published annual yield in percent, by symbol; contracts with none are absent. */
  yields: Readonly<Record<string, number>>;
};

/** What is stored under {@link SEEN_YIELDS_KEY}, as JSON: one entry per market key (`USDTRY`, …). */
export type SeenYields = Readonly<Record<string, SeenMarket>>;

/** Never a market key or symbol, and assigning it would change an object's prototype, so it is skipped. */
const UNSAFE_KEY = '__proto__';

/**
 * How a published `-0` is stored: JSON writes `-0` as `0`, but the board writes it as "-0.00%", so
 * keeping it as published needs its own spelling. Read back as `-0`.
 */
const NEGATIVE_ZERO = '-0';

function keepNegativeZero(_key: string, value: unknown): unknown {
  return Object.is(value, -0) ? NEGATIVE_ZERO : value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A market entry as stored, or `null` when it isn't one (then that market reads as not seen). */
function seenMarketOrNull(value: unknown): SeenMarket | null {
  if (!isRecord(value)) return null;
  const { generatedAt, yields } = value;
  if (typeof generatedAt !== 'string' || !isRecord(yields)) return null;
  const kept: Record<string, number> = {};
  for (const [symbol, percent] of Object.entries(yields)) {
    if (symbol === UNSAFE_KEY) continue;
    if (percent === NEGATIVE_ZERO) {
      kept[symbol] = -0;
      continue;
    }
    if (typeof percent !== 'number' || !Number.isFinite(percent)) return null;
    kept[symbol] = percent;
  }
  return { generatedAt, yields: kept };
}

/**
 * The stored text read as {@link readSeenYields} reads it: every well-formed market entry, or none
 * when the text is missing, not JSON or not an object. Never throws.
 */
export function parseSeenYields(text: string | null): SeenYields {
  if (text === null) return {};
  try {
    const stored: unknown = JSON.parse(text);
    if (!isRecord(stored)) return {};
    const seen: Record<string, SeenMarket> = {};
    for (const [key, value] of Object.entries(stored)) {
      if (key === UNSAFE_KEY) continue;
      const entry = seenMarketOrNull(value);
      if (entry !== null) seen[key] = entry;
    }
    return seen;
  } catch {
    return {};
  }
}

/**
 * Market `key`'s entry in `seen`, or `null` when it has none. Only the object's own entries count,
 * so a market key such as `constructor` never reads an inherited property.
 */
export function seenMarketIn(seen: SeenYields, key: string): SeenMarket | null {
  return Object.prototype.hasOwnProperty.call(seen, key) ? (seen[key] ?? null) : null;
}

/** Every market's yields as last shown, or none when there is no usable entry. Never throws. */
export async function readSeenYields(storage: KeyValueStorage): Promise<SeenYields> {
  try {
    return parseSeenYields(await storage.getItem(SEEN_YIELDS_KEY));
  } catch {
    return {};
  }
}

/** `market`'s entry as the board shows it from a file generated at `generatedAt`: each published yield, as published. */
export function seenMarketOf(market: Pick<Market, 'contracts'>, generatedAt: string): SeenMarket {
  const yields: Record<string, number> = {};
  for (const { symbol, annualizedYieldPercent } of market.contracts) {
    if (symbol === UNSAFE_KEY) continue;
    if (typeof annualizedYieldPercent === 'number' && Number.isFinite(annualizedYieldPercent)) {
      yields[symbol] = annualizedYieldPercent;
    }
  }
  return { generatedAt, yields };
}

/**
 * Remembers `entry` as market `key`'s yields, keeping the other markets' entries (a stored value
 * that can't be read is replaced). Returns whether it was saved; storage failures are reported as
 * `false`, never thrown.
 */
export async function saveSeenMarket(storage: KeyValueStorage, key: string, entry: SeenMarket): Promise<boolean> {
  try {
    const seen = parseSeenYields(await storage.getItem(SEEN_YIELDS_KEY));
    if (key === UNSAFE_KEY) return false;
    const next: Record<string, SeenMarket> = {
      ...seen,
      [key]: { generatedAt: entry.generatedAt, yields: { ...entry.yields } },
    };
    await storage.setItem(SEEN_YIELDS_KEY, JSON.stringify(next, keepNegativeZero));
    return true;
  } catch {
    return false;
  }
}
