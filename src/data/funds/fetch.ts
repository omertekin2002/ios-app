/**
 * Fetches fund-returns' public `funds.json` (about 1.7 MB) and reads it through the schema reader.
 *
 * Every failure is one of four typed errors: the shared `NetworkError`, `TimeoutError` and
 * `HttpStatusError` (from `../http.ts`), or the reader's `InvalidFundsDataError`.
 *
 * Pure module: `fetch` is injected, so `node --test` can run it with a fake.
 */

import { FETCH_TIMEOUT_MS, fetchJson, fetchJsonConditional, type FetchLike } from '../http.ts';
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

export type FetchFundsConditionalOptions = FetchFundsOptions & {
  /** The ETag of the copy the app already has (see `fetchJsonConditional`). */
  ifNoneMatch?: string | null;
};

/**
 * What {@link fetchFundsConditional} got: `not-modified` when the server confirmed the app's copy
 * (HTTP 304: nothing downloaded or parsed), else the snapshot with the body as served (`rawJson`,
 * which the cache stores as is instead of serializing the parsed file again) and its ETag.
 */
export type ConditionalFetchedFunds =
  | { kind: 'not-modified'; etag: string | null }
  | (FetchedFunds & { kind: 'ok'; rawJson: string; etag: string | null });

/**
 * {@link fetchFunds} that revalidates the app's copy: with `ifNoneMatch` an HTTP 304 answer returns
 * `not-modified` without downloading the 1.7 MB body.
 *
 * @throws {NetworkError | TimeoutError | HttpStatusError | InvalidFundsDataError}
 */
export async function fetchFundsConditional({
  fetch,
  url = FUNDS_URL,
  timeoutMs = FETCH_TIMEOUT_MS,
  ifNoneMatch,
}: FetchFundsConditionalOptions): Promise<ConditionalFetchedFunds> {
  const result = await fetchJsonConditional({
    fetch,
    url,
    timeoutMs,
    subject: 'the fund data',
    invalidJson: () => new InvalidFundsDataError('$', 'the response is not valid JSON'),
    ifNoneMatch,
  });
  if (result.kind === 'not-modified') return result;
  return { kind: 'ok', raw: result.data, rawJson: result.raw, snapshot: parseFundsSnapshot(result.data), etag: result.etag };
}
