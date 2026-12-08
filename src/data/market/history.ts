/**
 * Typed reader for futuresyield's end-of-day history archive, one file per market
 * (`data/history/markets/<MARKET>.json`, file schema version 1).
 *
 * Each archived day is the same schema-4 market object `market.json` holds, read with the same
 * reader (`readMarket` in `schema.ts`). Values are kept exactly as published; nothing is recalculated.
 * A malformed top level is fatal (a typed error); a single malformed day is skipped and counted, like
 * a malformed fund in `funds.json`, so one bad close never hides the rest.
 *
 * Pure module: no React Native imports, so `node --test` can run it directly.
 */

import { readMarket, SUPPORTED_SCHEMA_VERSION, type Market } from './schema.ts';

/** The history file's own `schema_version`. */
export const SUPPORTED_HISTORY_SCHEMA_VERSION = 1;

export type HistoryDay = {
  /** The session the close belongs to (YYYY-MM-DD), as published. */
  date: string;
  /** The archived snapshot's own `market_date` (YYYY-MM-DD). */
  marketDate: string;
  /** ISO 8601 time the archived snapshot was generated, as published. */
  generatedAt: string;
  market: Market;
};

export type MarketHistory = {
  /** The market key, e.g. `USDTRY`. */
  market: string;
  /** Every readable day, in date order (oldest first). */
  days: HistoryDay[];
  /** How many archived days could not be read and were left out. */
  skipped: number;
};

/** The history file declares a `schema_version` this app does not read. */
export class UnsupportedHistorySchemaError extends Error {
  readonly version: unknown;

  constructor(version: unknown) {
    super(
      `Unsupported history archive schema version ${JSON.stringify(version)}; ` +
        `expected ${SUPPORTED_HISTORY_SCHEMA_VERSION}`,
    );
    this.name = 'UnsupportedHistorySchemaError';
    this.version = version;
  }
}

/** The history file has the supported version but its top level has the wrong shape. */
export class InvalidHistoryDataError extends Error {
  readonly path: string;

  constructor(path: string, reason: string) {
    super(`Invalid history archive at ${path}: ${reason}`);
    this.name = 'InvalidHistoryDataError';
    this.path = path;
  }
}

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function isIsoDate(value: unknown): value is string {
  return typeof value === 'string' && ISO_DATE.test(value);
}

/** One archived day, or `null` when it can't be read (it is then skipped). */
function readDay(value: unknown, marketKey: string, path: string): HistoryDay | null {
  if (!isObject(value)) return null;
  if (value.schema_version !== SUPPORTED_SCHEMA_VERSION) return null;
  const { date, market_date: marketDate, generated_at: generatedAt } = value;
  if (!isIsoDate(date) || !isIsoDate(marketDate)) return null;
  if (typeof generatedAt !== 'string' || Number.isNaN(Date.parse(generatedAt))) return null;
  try {
    return { date, marketDate, generatedAt, market: readMarket(marketKey, value.market, `${path}.market`) };
  } catch {
    return null;
  }
}

/**
 * Reads a parsed history file for `marketKey`.
 *
 * @throws {UnsupportedHistorySchemaError} when the file's `schema_version` is not 1.
 * @throws {InvalidHistoryDataError} when the top level is malformed or the file is for another market.
 */
export function parseMarketHistory(json: unknown, marketKey: string): MarketHistory {
  if (!isObject(json)) throw new InvalidHistoryDataError('$', 'must be an object');
  if (json.schema_version !== SUPPORTED_HISTORY_SCHEMA_VERSION) {
    throw new UnsupportedHistorySchemaError(json.schema_version);
  }
  if (json.market !== marketKey) {
    throw new InvalidHistoryDataError('market', `must be ${JSON.stringify(marketKey)}, got ${JSON.stringify(json.market)}`);
  }
  if (!Array.isArray(json.days)) throw new InvalidHistoryDataError('days', 'must be a list');

  const days: HistoryDay[] = [];
  let skipped = 0;
  json.days.forEach((value, index) => {
    const day = readDay(value, marketKey, `days[${index}]`);
    if (day === null) skipped += 1;
    else days.push(day);
  });
  // Date order, whatever order the file lists them in (a stable sort keeps same-date days as listed).
  days.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { market: marketKey, days, skipped };
}

/** The date of the latest readable archived day, or `null` with none. */
export function latestHistoryDate(history: MarketHistory): string | null {
  return history.days.at(-1)?.date ?? null;
}
