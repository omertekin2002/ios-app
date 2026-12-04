/**
 * Fetches futuresyield's public `market.json` and reads it through the schema reader.
 *
 * Every failure is one of five typed errors: {@link NetworkError}, {@link TimeoutError},
 * {@link HttpStatusError} (shared with every feed, from `../http.ts`), or the reader's
 * `UnsupportedSchemaError` and `InvalidMarketDataError`.
 *
 * Pure module: `fetch` is injected, so `node --test` can run it with a fake.
 */

import { FETCH_TIMEOUT_MS, fetchJson, type FetchLike } from '../http.ts';
import { InvalidMarketDataError, parseMarketSnapshot, type MarketSnapshot } from './schema.ts';

export { FETCH_TIMEOUT_MS, HttpStatusError, NetworkError, TimeoutError, type FetchLike } from '../http.ts';

/** The one place the data URL lives. */
export const MARKET_URL = 'https://omertekin2002.github.io/futuresyield/data/market.json';

export type FetchedMarket = {
  /** The parsed JSON exactly as served, for the cache. */
  raw: unknown;
  snapshot: MarketSnapshot;
};

export type FetchMarketOptions = {
  fetch: FetchLike;
  url?: string;
  timeoutMs?: number;
};

/**
 * Downloads and reads the snapshot. The timeout covers the whole response, body included.
 *
 * @throws {NetworkError | TimeoutError | HttpStatusError | UnsupportedSchemaError | InvalidMarketDataError}
 */
export async function fetchMarket({
  fetch,
  url = MARKET_URL,
  timeoutMs = FETCH_TIMEOUT_MS,
}: FetchMarketOptions): Promise<FetchedMarket> {
  const raw = await fetchJson({
    fetch,
    url,
    timeoutMs,
    subject: 'the market data',
    invalidJson: () => new InvalidMarketDataError('$', 'the response is not valid JSON'),
  });
  return { raw, snapshot: parseMarketSnapshot(raw) };
}
