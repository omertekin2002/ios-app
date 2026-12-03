/**
 * Fetches futuresyield's public `market.json` and reads it through the schema reader.
 *
 * Every failure is one of five typed errors: {@link NetworkError}, {@link TimeoutError},
 * {@link HttpStatusError}, or the reader's `UnsupportedSchemaError` and `InvalidMarketDataError`.
 *
 * Pure module: `fetch` is injected, so `node --test` can run it with a fake.
 */

import { InvalidMarketDataError, parseMarketSnapshot, type MarketSnapshot } from './schema.ts';

/** The one place the data URL lives. */
export const MARKET_URL = 'https://omertekin2002.github.io/futuresyield/data/market.json';

export const FETCH_TIMEOUT_MS = 10_000;

/** The request did not reach the server or the response never arrived (offline, DNS, TLS…). */
export class NetworkError extends Error {
  constructor(cause: unknown) {
    super(`Could not reach the market data: ${cause instanceof Error ? cause.message : String(cause)}`);
    this.name = 'NetworkError';
  }
}

/** No complete response within the timeout. */
export class TimeoutError extends Error {
  readonly timeoutMs: number;

  constructor(timeoutMs: number) {
    super(`The market data did not arrive within ${Math.round(timeoutMs / 1000)} s`);
    this.name = 'TimeoutError';
    this.timeoutMs = timeoutMs;
  }
}

/** The server answered with a status other than 2xx. */
export class HttpStatusError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`The market data server answered HTTP ${status}`);
    this.name = 'HttpStatusError';
    this.status = status;
  }
}

/** The subset of the Fetch API this module uses, so tests can pass a fake. */
export type FetchLike = (
  url: string,
  init: { signal: AbortSignal; cache?: 'no-cache'; headers?: Record<string, string> },
) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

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
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Rejects on timeout even if the fetch implementation ignores the abort signal.
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new TimeoutError(timeoutMs));
    }, timeoutMs);
  });

  const download = async (): Promise<string> => {
    let response: Awaited<ReturnType<FetchLike>>;
    try {
      // `no-cache` revalidates with the server (ETag) instead of reusing a copy up to 10 min old.
      response = await fetch(url, {
        signal: controller.signal,
        cache: 'no-cache',
        headers: { Accept: 'application/json' },
      });
    } catch (error) {
      if (controller.signal.aborted) throw new TimeoutError(timeoutMs);
      throw new NetworkError(error);
    }
    if (!response.ok) throw new HttpStatusError(response.status);
    try {
      return await response.text();
    } catch (error) {
      if (controller.signal.aborted) throw new TimeoutError(timeoutMs);
      throw new NetworkError(error);
    }
  };

  let body: string;
  try {
    body = await Promise.race([download(), timeout]);
  } finally {
    clearTimeout(timer);
  }

  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    throw new InvalidMarketDataError('$', 'the response is not valid JSON');
  }
  return { raw, snapshot: parseMarketSnapshot(raw) };
}
