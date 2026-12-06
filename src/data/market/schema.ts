/**
 * Typed reader for futuresyield's `market.json` (schema version 4).
 *
 * Hand-written on purpose (no validation dependency). It checks only the parts of the file the app
 * uses and ignores every other field, so futuresyield can add fields without breaking the app.
 * Values are kept exactly as published: missing numbers stay `null`, never `0`.
 *
 * Pure module: no React Native imports, so `node --test` can run it directly.
 */

export const SUPPORTED_SCHEMA_VERSION = 4;

export type MarketSnapshot = {
  schemaVersion: typeof SUPPORTED_SCHEMA_VERSION;
  /** ISO 8601 timestamp with offset, as published. */
  generatedAt: string;
  /** ISO date (YYYY-MM-DD). */
  marketDate: string;
  timezone: string;
  /** How often futuresyield means to publish, in minutes; `null` when the file does not say. */
  refreshIntervalMinutes: number | null;
  defaultMarket: string;
  /** Market keys in display order; each is a key of `markets`. */
  marketOrder: string[];
  markets: Record<string, Market>;
};

export type Market = {
  key: string;
  pair: string;
  /** Number of fraction digits for this market's prices. */
  priceDigits: number;
  spot: Spot;
  /** Sorted by maturity, as published. */
  contracts: Contract[];
};

export type Spot = {
  last: number;
  changePercent: number | null;
  updatedAt: string | null;
};

export type Contract = {
  symbol: string;
  label: string;
  /** ISO date (YYYY-MM-DD). */
  maturityDate: string;
  daysToMaturity: number;
  last: number | null;
  bid: number | null;
  ask: number | null;
  changePercent: number | null;
  premiumPercent: number | null;
  annualizedYieldPercent: number | null;
  updatedAt: string | null;
  /** `available` or `unavailable` today; kept open so a new status shows as not available. */
  status: string;
  /** The fields below are optional in the file: absent reads as `null`, so the board never breaks. */
  annualizedPremiumPercent: number | null;
  dailyYieldPercent: number | null;
  monthlyYieldPercent: number | null;
  /** Where the price came from, e.g. `TradingView via borsapy`. */
  source: string | null;
};

/** The file declares a `schema_version` this app does not read. */
export class UnsupportedSchemaError extends Error {
  readonly version: unknown;

  constructor(version: unknown) {
    super(
      `Unsupported market data schema version ${JSON.stringify(version)}; ` +
        `expected ${SUPPORTED_SCHEMA_VERSION}`,
    );
    this.name = 'UnsupportedSchemaError';
    this.version = version;
  }
}

/** The file has the supported version but a field has the wrong shape. */
export class InvalidMarketDataError extends Error {
  /** Path of the bad field, e.g. `markets.USDTRY.contracts[3].symbol`. */
  readonly path: string;

  constructor(path: string, reason: string) {
    super(`Invalid market data at ${path}: ${reason}`);
    this.name = 'InvalidMarketDataError';
    this.path = path;
  }
}

type JsonObject = Record<string, unknown>;

function has(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function describe(value: unknown): string {
  if (value === undefined) return 'missing';
  return `got ${JSON.stringify(value)}`;
}

function join(path: string, key: string): string {
  return path === '' ? key : `${path}.${key}`;
}

function object(value: unknown, path: string): JsonObject {
  if (!isObject(value)) throw new InvalidMarketDataError(path || '$', `must be an object, ${describe(value)}`);
  return value;
}

function string(obj: JsonObject, key: string, path: string): string {
  const value = obj[key];
  if (typeof value !== 'string' || value === '') {
    throw new InvalidMarketDataError(join(path, key), `must be a non-empty string, ${describe(value)}`);
  }
  return value;
}

function stringOrNull(obj: JsonObject, key: string, path: string): string | null {
  const value = obj[key];
  if (value === null) return null;
  if (typeof value !== 'string' || value === '') {
    throw new InvalidMarketDataError(join(path, key), `must be a non-empty string or null, ${describe(value)}`);
  }
  return value;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function number(obj: JsonObject, key: string, path: string): number {
  const value = obj[key];
  if (!isFiniteNumber(value)) {
    throw new InvalidMarketDataError(join(path, key), `must be a finite number, ${describe(value)}`);
  }
  return value;
}

/** A number the source may leave `null`. The key must still be present. */
function numberOrNull(obj: JsonObject, key: string, path: string): number | null {
  const value = obj[key];
  if (value === null) return null;
  if (!isFiniteNumber(value)) {
    throw new InvalidMarketDataError(join(path, key), `must be a finite number or null, ${describe(value)}`);
  }
  return value;
}

/** An ISO 8601 timestamp that `Date.parse` understands; freshness and caching compare these. */
function timestamp(obj: JsonObject, key: string, path: string): string {
  const value = string(obj, key, path);
  if (Number.isNaN(Date.parse(value))) {
    throw new InvalidMarketDataError(join(path, key), `must be an ISO 8601 timestamp, ${describe(value)}`);
  }
  return value;
}

/** An optional number: absent or `null` gives `null`; any other value must be a finite number. */
function numberOrAbsent(obj: JsonObject, key: string, path: string): number | null {
  return obj[key] === undefined ? null : numberOrNull(obj, key, path);
}

/** An optional string: absent or `null` gives `null`; any other value must be a non-empty string. */
function stringOrAbsent(obj: JsonObject, key: string, path: string): string | null {
  return obj[key] === undefined ? null : stringOrNull(obj, key, path);
}

/** An optional positive integer: absent or `null` gives `null`. */
function positiveIntegerOrAbsent(obj: JsonObject, key: string, path: string): number | null {
  const value = obj[key];
  if (value === undefined || value === null) return null;
  if (!Number.isInteger(value) || (value as number) <= 0) {
    throw new InvalidMarketDataError(join(path, key), `must be an integer > 0 or absent, ${describe(value)}`);
  }
  return value as number;
}

function nonNegativeInteger(obj: JsonObject, key: string, path: string): number {
  const value = obj[key];
  if (!Number.isInteger(value) || (value as number) < 0) {
    throw new InvalidMarketDataError(join(path, key), `must be an integer >= 0, ${describe(value)}`);
  }
  return value as number;
}

function readSpot(value: unknown, path: string): Spot {
  const spot = object(value, path);
  return {
    last: number(spot, 'last', path),
    changePercent: numberOrNull(spot, 'change_percent', path),
    updatedAt: spot.updated_at === undefined ? null : stringOrNull(spot, 'updated_at', path),
  };
}

function readContract(value: unknown, path: string): Contract {
  const contract = object(value, path);
  return {
    symbol: string(contract, 'symbol', path),
    label: string(contract, 'label', path),
    maturityDate: string(contract, 'maturity_date', path),
    daysToMaturity: nonNegativeInteger(contract, 'days_to_maturity', path),
    last: numberOrNull(contract, 'last', path),
    bid: numberOrNull(contract, 'bid', path),
    ask: numberOrNull(contract, 'ask', path),
    changePercent: numberOrNull(contract, 'change_percent', path),
    premiumPercent: numberOrNull(contract, 'premium_percent', path),
    annualizedYieldPercent: numberOrNull(contract, 'annualized_yield_percent', path),
    updatedAt: stringOrNull(contract, 'updated_at', path),
    status: string(contract, 'status', path),
    annualizedPremiumPercent: numberOrAbsent(contract, 'annualized_premium_percent', path),
    dailyYieldPercent: numberOrAbsent(contract, 'daily_yield_percent', path),
    monthlyYieldPercent: numberOrAbsent(contract, 'monthly_yield_percent', path),
    source: stringOrAbsent(contract, 'source', path),
  };
}

/**
 * Reads one market object (`markets.<key>` in `market.json`, or an archived day's `market` in the
 * history file), checking that its `key` is `expectedKey`.
 *
 * @throws {InvalidMarketDataError} when a field the app uses has the wrong shape; `path` names it.
 */
export function readMarket(expectedKey: string, value: unknown, path: string): Market {
  const market = object(value, path);
  const key = string(market, 'key', path);
  if (key !== expectedKey) {
    throw new InvalidMarketDataError(join(path, 'key'), `must be ${JSON.stringify(expectedKey)}, got ${JSON.stringify(key)}`);
  }
  const contracts = market.contracts;
  const contractsPath = join(path, 'contracts');
  if (!Array.isArray(contracts) || contracts.length === 0) {
    throw new InvalidMarketDataError(contractsPath, `must be a non-empty list, ${describe(contracts)}`);
  }
  return {
    key,
    pair: string(market, 'pair', path),
    priceDigits: nonNegativeInteger(market, 'price_digits', path),
    spot: readSpot(market.spot, join(path, 'spot')),
    contracts: contracts.map((contract, index) => readContract(contract, `${contractsPath}[${index}]`)),
  };
}

/**
 * Reads a parsed `market.json` into a typed snapshot.
 *
 * @throws {UnsupportedSchemaError} when `schema_version` is not 4.
 * @throws {InvalidMarketDataError} when a field the app uses has the wrong shape; `path` names it.
 */
export function parseMarketSnapshot(json: unknown): MarketSnapshot {
  const root = object(json, '');
  if (root.schema_version !== SUPPORTED_SCHEMA_VERSION) {
    throw new UnsupportedSchemaError(root.schema_version);
  }

  const marketsValue = object(root.markets, 'markets');
  const markets: Record<string, Market> = {};
  for (const [key, market] of Object.entries(marketsValue)) {
    markets[key] = readMarket(key, market, `markets.${key}`);
  }

  const order = root.market_order;
  if (!Array.isArray(order) || order.length === 0) {
    throw new InvalidMarketDataError('market_order', `must be a non-empty list, ${describe(order)}`);
  }
  const marketOrder = order.map((key, index) => {
    if (typeof key !== 'string' || !has(markets, key)) {
      throw new InvalidMarketDataError(`market_order[${index}]`, `must be a key of markets, ${describe(key)}`);
    }
    return key;
  });

  const defaultMarket = string(root, 'default_market', '');
  if (!has(markets, defaultMarket)) {
    throw new InvalidMarketDataError('default_market', `must be a key of markets, got ${JSON.stringify(defaultMarket)}`);
  }

  return {
    schemaVersion: SUPPORTED_SCHEMA_VERSION,
    generatedAt: timestamp(root, 'generated_at', ''),
    marketDate: string(root, 'market_date', ''),
    timezone: string(root, 'timezone', ''),
    refreshIntervalMinutes: positiveIntegerOrAbsent(root, 'refresh_interval_minutes', ''),
    defaultMarket,
    marketOrder,
    markets,
  };
}

/** The market the board opens on: `default_market` (checked by the reader to exist). */
export function defaultMarketOf(snapshot: MarketSnapshot): Market {
  const market = snapshot.markets[snapshot.defaultMarket];
  if (market === undefined) throw new Error(`Default market ${snapshot.defaultMarket} is missing`);
  return market;
}
