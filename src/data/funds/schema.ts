/**
 * Typed reader for fund-returns' `funds.json` (TEFAS investment funds).
 *
 * The file has no schema version. The reader checks the top level (`fetchedAt`, `funds`) and throws
 * {@link InvalidFundsDataError} when it is not the expected shape. A single fund entry without a
 * string `code` and `name` is skipped, so one bad row never hides the other funds. Values are kept
 * exactly as published: a `null` (or malformed) return, risk or size reads as missing, never `0`.
 * Of each fund's daily `prices` only the latest is kept, with its date from the top-level
 * `priceDates` (see {@link latestPriceOf}); a malformed `prices` or `priceDates` reads as no latest
 * price and never rejects the file. Unknown fields are ignored, so fund-returns can add fields.
 *
 * Pure module: no React Native imports, so `node --test` can run it directly.
 */

export type FundReturns = {
  '1m': number | null;
  '3m': number | null;
  '6m': number | null;
  '1y': number | null;
  ytd: number | null;
  '3y': number | null;
  '5y': number | null;
};

export type Fund = {
  /** TEFAS fund code, e.g. `AAL`. */
  code: string;
  name: string;
  /** e.g. "Hisse Senedi Şemsiye Fonu"; `null` when missing. */
  umbrella: string | null;
  /** TEFAS risk class 1–7; `null` when not published. */
  risk: number | null;
  /** Returns in percent units (39.1 means 39.1%), as published. */
  returns: FundReturns;
  /** Fund size in TRY, as published. */
  size: number | null;
  /** The last published price and its date; `null` when it can't be read (see {@link latestPriceOf}). */
  latestPrice: LatestPrice | null;
};

export type LatestPrice = {
  /** The fund's unit price in TRY, as published, e.g. `3.803447`. */
  price: number;
  /** The trading day it is for, as published in `priceDates`, e.g. `2026-12-03`. */
  date: string;
};

export type FundsSnapshot = {
  /** ISO 8601 UTC time fund-returns fetched the data, e.g. `2026-12-03T07:15:32Z`. */
  fetchedAt: string;
  funds: Fund[];
  /** How many entries were skipped because they had no string `code` or `name`. */
  skipped: number;
};

/** The top level of the file is not the shape this app reads. */
export class InvalidFundsDataError extends Error {
  /** Path of the bad field, e.g. `funds`. */
  readonly path: string;

  constructor(path: string, reason: string) {
    super(`Invalid fund data at ${path}: ${reason}`);
    this.name = 'InvalidFundsDataError';
    this.path = path;
  }
}

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function describe(value: unknown): string {
  return value === undefined ? 'missing' : `got ${JSON.stringify(value)?.slice(0, 80)}`;
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function readReturns(value: unknown): FundReturns {
  const returns = isObject(value) ? value : {};
  return {
    '1m': numberOrNull(returns['1m']),
    '3m': numberOrNull(returns['3m']),
    '6m': numberOrNull(returns['6m']),
    '1y': numberOrNull(returns['1y']),
    ytd: numberOrNull(returns.ytd),
    '3y': numberOrNull(returns['3y']),
    '5y': numberOrNull(returns['5y']),
  };
}

/**
 * A fund's latest price: the last entry of its `prices`, dated by the entry of the top-level
 * `priceDates` at the same index (the two lists are parallel, oldest first). `null` when `prices`
 * is missing, not a list or empty, its last entry is not a finite number, its length differs from
 * `priceDates` (so the index can't be trusted), or that date is not a non-empty string.
 */
export function latestPriceOf(prices: unknown, priceDates: readonly unknown[] | null): LatestPrice | null {
  if (!Array.isArray(prices) || prices.length === 0 || priceDates === null) return null;
  if (prices.length !== priceDates.length) return null;
  const index = prices.length - 1;
  const price = numberOrNull(prices[index]);
  const date = nonEmptyString(priceDates[index]);
  return price === null || date === null ? null : { price, date };
}

/** One fund, or `null` when the entry has no string `code` and `name` and must be skipped. */
function readFund(value: unknown, priceDates: readonly unknown[] | null): Fund | null {
  if (!isObject(value)) return null;
  const code = nonEmptyString(value.code);
  const name = nonEmptyString(value.name);
  if (code === null || name === null) return null;
  const risk = value.risk;
  return {
    code,
    name,
    umbrella: nonEmptyString(value.umbrella),
    risk: Number.isInteger(risk) ? (risk as number) : null,
    returns: readReturns(value.returns),
    size: numberOrNull(value.size),
    latestPrice: latestPriceOf(value.prices, priceDates),
  };
}

/**
 * Reads a parsed `funds.json` into a typed snapshot.
 *
 * @throws {InvalidFundsDataError} when the top level is not an object with a timestamp `fetchedAt`
 *   and a `funds` list.
 */
export function parseFundsSnapshot(json: unknown): FundsSnapshot {
  if (!isObject(json)) throw new InvalidFundsDataError('$', `must be an object, ${describe(json)}`);
  const { fetchedAt, funds } = json;
  if (typeof fetchedAt !== 'string' || Number.isNaN(Date.parse(fetchedAt))) {
    throw new InvalidFundsDataError('fetchedAt', `must be an ISO 8601 timestamp, ${describe(fetchedAt)}`);
  }
  if (!Array.isArray(funds)) throw new InvalidFundsDataError('funds', `must be a list, ${describe(funds)}`);

  const priceDates = Array.isArray(json.priceDates) ? (json.priceDates as unknown[]) : null;
  const read: Fund[] = [];
  for (const entry of funds) {
    const fund = readFund(entry, priceDates);
    if (fund !== null) read.push(fund);
  }
  return { fetchedAt, funds: read, skipped: funds.length - read.length };
}
