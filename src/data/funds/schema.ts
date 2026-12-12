/**
 * Typed reader for fund-returns' `funds.json` (TEFAS investment funds).
 *
 * The file has no schema version. The reader checks the top level (`fetchedAt`, `funds`) and throws
 * {@link InvalidFundsDataError} when it is not the expected shape. A single fund entry without a
 * string `code` and `name` is skipped, so one bad row never hides the other funds. Values are kept
 * exactly as published: a `null` (or malformed) return, risk or size reads as missing, never `0`.
 * Each fund's daily `prices` are kept as a series dated by the top-level `priceDates` (see
 * {@link priceHistoryOf}), and its latest price on its own (see {@link latestPriceOf}); a malformed
 * `prices` or `priceDates` reads as no history and no latest price, and never rejects the file.
 * Unknown fields are ignored, so fund-returns can add fields.
 *
 * The price series is read lazily: parsing keeps each fund's prices in one shared `Float64Array`
 * (exact, with `NaN` for a gap) and builds a fund's `priceHistory` points the first time it is read
 * (the live file has about 139,000), then keeps them. `priceHistory` is an ordinary enumerable
 * property to every reader (spread, `JSON.stringify`, deep equality). {@link parseFundsIndexSnapshot}
 * reads a compact index of the file without `prices`, loading one fund's prices on demand.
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
  /** Every published daily price, oldest first; empty when it can't be read (see {@link priceHistoryOf}). */
  priceHistory: PricePoint[];
};

/** One trading day of a fund's price history. */
export type PricePoint = {
  /** The trading day, as published in `priceDates`, e.g. `2026-12-03`. */
  date: string;
  /** The unit price in TRY, as published; `null` when that day's price is missing or not a number. */
  price: number | null;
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

/**
 * A fund's daily price series: one point per entry of its `prices`, oldest first, dated by the
 * entry of the top-level `priceDates` at the same index. A missing or non-finite price stays in
 * the series as `price: null` (a gap), never `0`. Empty when `prices` or `priceDates` is missing or
 * not a list, their lengths differ (so the dates can't be trusted), or any date is not a non-empty
 * string.
 */
export function priceHistoryOf(prices: unknown, priceDates: readonly unknown[] | null): PricePoint[] {
  return seriesOf(prices, priceDates === null ? null : datesOf(priceDates));
}

/**
 * The dates a parsed `funds.json`'s price series are dated by: its `priceDates` when that is a list
 * of non-empty strings, else `null` (and then no fund has a series). What the iOS funds archive keeps
 * as its `priceDates`, so the native parity check compares the two.
 */
export function seriesDatesOf(json: unknown): readonly string[] | null {
  if (!isObject(json) || !Array.isArray(json.priceDates)) return null;
  return datesOf(json.priceDates);
}

/** `priceDates` as strings, or `null` when any entry is not a non-empty string. */
function datesOf(priceDates: readonly unknown[]): readonly string[] | null {
  for (const date of priceDates) if (nonEmptyString(date) === null) return null;
  return priceDates as readonly string[];
}

/** {@link priceHistoryOf} with the dates already checked once for the whole file. */
function seriesOf(prices: unknown, dates: readonly string[] | null): PricePoint[] {
  if (!Array.isArray(prices) || dates === null || prices.length !== dates.length) return [];
  const series: PricePoint[] = new Array(prices.length);
  for (let i = 0; i < prices.length; i++) series[i] = { date: dates[i] as string, price: numberOrNull(prices[i]) };
  return series;
}

/**
 * One fund read from an entry with a string `code` and `name`, with a lazy `priceHistory`: an
 * enumerable accessor that builds the series with `load` on first read, then replaces itself with a
 * plain data property holding it (so later reads are plain reads, and whatever `load` held can be
 * freed). Assigning it works as on a plain object.
 */
function readFund(
  value: JsonObject,
  code: string,
  name: string,
  latestPrice: LatestPrice | null,
  load: () => PricePoint[],
): Fund {
  let history: PricePoint[] | undefined;
  // The closures below hold only the series and its loader, never the parsed entry (or its `prices`).
  const settle = (series: PricePoint[]): void => {
    history = series;
    try {
      Object.defineProperty(fund, 'priceHistory', { value: series, writable: true, enumerable: true, configurable: true });
    } catch {
      // A frozen or sealed fund keeps the accessor, which still answers from `history`.
    }
  };
  const risk = value.risk;
  const fund: Fund = {
    code,
    name,
    umbrella: nonEmptyString(value.umbrella),
    risk: Number.isInteger(risk) ? (risk as number) : null,
    returns: readReturns(value.returns),
    size: numberOrNull(value.size),
    latestPrice,
    get priceHistory(): PricePoint[] {
      if (history === undefined) {
        let series: PricePoint[];
        try {
          series = load();
        } catch {
          series = [];
        }
        settle(series);
      }
      return history as PricePoint[];
    },
    set priceHistory(series: PricePoint[]) {
      settle(series);
    },
  };
  return fund;
}

const noHistory = (): PricePoint[] => [];

/**
 * Every fund's validated prices, copied once into one `Float64Array` (a gap, i.e. a missing or
 * non-finite price, is `NaN`), so parsing allocates one buffer instead of a point per price.
 */
class PriceStore {
  private readonly values: Float64Array;
  private next = 0;
  readonly dates: readonly string[];

  constructor(dates: readonly string[], series: number) {
    this.dates = dates;
    this.values = new Float64Array(series * dates.length);
  }

  /** Copies one fund's `prices` (as long as `dates`) and returns a loader for its points. */
  add(prices: readonly unknown[]): () => PricePoint[] {
    const { values, dates } = this;
    const offset = this.next;
    const length = dates.length;
    this.next += length;
    for (let i = 0; i < length; i++) {
      const price = prices[i];
      values[offset + i] = typeof price === 'number' && Number.isFinite(price) ? price : Number.NaN;
    }
    return () => {
      const series: PricePoint[] = new Array(length);
      for (let i = 0; i < length; i++) {
        const price = values[offset + i] as number;
        series[i] = { date: dates[i] as string, price: Number.isNaN(price) ? null : price };
      }
      return series;
    };
  }
}

/**
 * Reads `prices` for one fund, synchronously and on demand: the fund's daily prices in the order of
 * the index's `priceDates` (a gap as `null` or `NaN`), or `null` when there are none. Used by
 * {@link parseFundsIndexSnapshot}, e.g. backed by a memory-mapped file of every fund's prices.
 */
export type FundPriceLoader = (code: string) => ArrayLike<number | null> | null;

/** A loader's series for `code` as points; empty when it has none, it throws or its length is not `dates`'. */
function loadedSeries(load: FundPriceLoader, code: string, dates: readonly string[]): PricePoint[] {
  const prices = load(code);
  if (typeof prices !== 'object' || prices === null || prices.length !== dates.length) return [];
  const series: PricePoint[] = new Array(dates.length);
  for (let i = 0; i < dates.length; i++) series[i] = { date: dates[i] as string, price: numberOrNull(prices[i]) };
  return series;
}

/** An index entry's `latestPrice`: `{ price, date }`, or a bare price dated by the last of `priceDates`. */
function indexLatestPrice(value: unknown, priceDates: readonly unknown[] | null): LatestPrice | null {
  if (isObject(value)) {
    const price = numberOrNull(value.price);
    const date = nonEmptyString(value.date);
    return price === null || date === null ? null : { price, date };
  }
  const price = numberOrNull(value);
  if (price === null || priceDates === null || priceDates.length === 0) return null;
  const date = nonEmptyString(priceDates[priceDates.length - 1]);
  return date === null ? null : { price, date };
}

/** Whether an entry will be read with a price series of its own (so it needs a slot in the store). */
function hasOwnSeries(value: unknown, dates: readonly string[]): boolean {
  return (
    isObject(value) &&
    nonEmptyString(value.code) !== null &&
    nonEmptyString(value.name) !== null &&
    Array.isArray(value.prices) &&
    value.prices.length === dates.length
  );
}

/**
 * The checked top level of a parsed `funds.json` (or of its index): its `fetchedAt` and `funds`
 * list. Exactly the checks {@link parseFundsSnapshot} makes before reading any fund, so a cache can
 * tell whether an entry is usable without reading every fund.
 *
 * @throws {InvalidFundsDataError} when the top level is not an object with a timestamp `fetchedAt`
 *   and a `funds` list.
 */
export function readFundsTopLevel(json: unknown): { fetchedAt: string; funds: readonly unknown[] } {
  if (!isObject(json)) throw new InvalidFundsDataError('$', `must be an object, ${describe(json)}`);
  const { fetchedAt, funds } = json;
  if (typeof fetchedAt !== 'string' || Number.isNaN(Date.parse(fetchedAt))) {
    throw new InvalidFundsDataError('fetchedAt', `must be an ISO 8601 timestamp, ${describe(fetchedAt)}`);
  }
  if (!Array.isArray(funds)) throw new InvalidFundsDataError('funds', `must be a list, ${describe(funds)}`);
  return { fetchedAt, funds };
}

/**
 * Reads the snapshot. Entries with `prices` (every entry of `funds.json`, or every entry when
 * `index` is not given) get their latest price and series from them; with `index`, entries without
 * `prices` take `latestPrice` from the entry and load their series with `index.load`, if any.
 */
function readSnapshot(json: unknown, index: { load: FundPriceLoader | null } | null): FundsSnapshot {
  const { fetchedAt, funds } = readFundsTopLevel(json);
  const priceDates = Array.isArray((json as JsonObject).priceDates) ? ((json as JsonObject).priceDates as unknown[]) : null;
  const checked = priceDates === null ? null : datesOf(priceDates);
  // A private copy: the series are built later, and must not see a later change to the parsed JSON.
  const dates = checked === null ? null : checked.slice();

  let store: PriceStore | null = null;
  if (dates !== null) {
    let series = 0;
    for (const entry of funds) if (hasOwnSeries(entry, dates)) series++;
    if (series > 0) store = new PriceStore(dates, series);
  }

  const read: Fund[] = [];
  for (const value of funds) {
    // An entry without a string `code` and `name` is skipped.
    if (!isObject(value)) continue;
    const code = nonEmptyString(value.code);
    const name = nonEmptyString(value.name);
    if (code === null || name === null) continue;
    const prices = value.prices;
    let latestPrice: LatestPrice | null;
    let load: () => PricePoint[];
    if (index === null || prices !== undefined) {
      latestPrice = latestPriceOf(prices, priceDates);
      load =
        store !== null && dates !== null && Array.isArray(prices) && prices.length === dates.length
          ? store.add(prices)
          : noHistory;
    } else {
      latestPrice = indexLatestPrice(value.latestPrice, priceDates);
      const loader = index.load;
      load = loader !== null && dates !== null ? () => loadedSeries(loader, code, dates) : noHistory;
    }
    read.push(readFund(value, code, name, latestPrice, load));
  }
  return { fetchedAt, funds: read, skipped: funds.length - read.length };
}

/**
 * Reads a parsed `funds.json` into a typed snapshot.
 *
 * @throws {InvalidFundsDataError} when the top level is not an object with a timestamp `fetchedAt`
 *   and a `funds` list.
 */
export function parseFundsSnapshot(json: unknown): FundsSnapshot {
  return readSnapshot(json, null);
}

/**
 * Reads a compact index of `funds.json` (as text or parsed): the same top level (`fetchedAt`,
 * `priceDates`, `funds`) and fund fields, but each fund without its `prices` list and with its
 * `latestPrice` as `{ "price": 3.803447, "date": "2026-12-03" }` (or a bare price, dated by the last
 * of `priceDates`). A fund's `priceHistory` is built the first time it is read, from
 * `priceLoader(code)` (its prices in `priceDates` order; empty when the loader has none, throws, or
 * gives a list of another length). An entry that still has `prices` is read as in `funds.json`, so
 * the full file reads here too, the same as with {@link parseFundsSnapshot}.
 *
 * @throws {InvalidFundsDataError} when the text is not JSON, or the top level is not an object with
 *   a timestamp `fetchedAt` and a `funds` list.
 */
export function parseFundsIndexSnapshot(index: unknown, priceLoader?: FundPriceLoader | null): FundsSnapshot {
  let json = index;
  if (typeof index === 'string') {
    try {
      json = JSON.parse(index);
    } catch {
      throw new InvalidFundsDataError('$', 'the index is not valid JSON');
    }
  }
  return readSnapshot(json, { load: priceLoader ?? null });
}
