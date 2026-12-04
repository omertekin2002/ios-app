/**
 * Fetches fund-returns' public `funds.json` (about 1.7 MB) and reads it through the schema reader.
 *
 * Every failure is one of four typed errors: the shared `NetworkError`, `TimeoutError` and
 * `HttpStatusError` (from `../http.ts`), or the reader's `InvalidFundsDataError`.
 *
 * Pure module: `fetch` is injected, so `node --test` can run it with a fake.
 */

import { FETCH_TIMEOUT_MS, fetchJson, type FetchLike } from '../http.ts';
import { InvalidFundsDataError, parseFundsSnapshot, type FundsSnapshot } from './schema.ts';

/** The one place the funds URL lives. */
export const FUNDS_URL = 'https://omertekin2002.github.io/fund-returns/data/funds.json';

export type FetchedFunds = {
  /** The parsed JSON exactly as served, for the cache. */
  raw: unknown;
  snapshot: FundsSnapshot;
};

export type FetchFundsOptions = {
  fetch: FetchLike;
  url?: string;
  timeoutMs?: number;
};

/** @throws {NetworkError | TimeoutError | HttpStatusError | InvalidFundsDataError} */
export async function fetchFunds({
  fetch,
  url = FUNDS_URL,
  timeoutMs = FETCH_TIMEOUT_MS,
}: FetchFundsOptions): Promise<FetchedFunds> {
  const raw = await fetchJson({
    fetch,
    url,
    timeoutMs,
    subject: 'the fund data',
    invalidJson: () => new InvalidFundsDataError('$', 'the response is not valid JSON'),
  });
  return { raw, snapshot: parseFundsSnapshot(raw) };
}
