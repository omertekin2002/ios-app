/**
 * The download every feed shares: a GET with a timeout over the whole response, and the three typed
 * transport errors ({@link NetworkError}, {@link TimeoutError}, {@link HttpStatusError}).
 *
 * {@link fetchJsonConditional} also revalidates with the server: given the ETag of the copy the app
 * already has, it sends `If-None-Match`, and an HTTP 304 answer comes back as `not-modified` without a
 * body to download or parse. Only send an ETag this module returned: GitHub Pages answers the CORS
 * preflight a cross-origin `If-None-Match` needs with HTTP 405, but it doesn't expose `ETag` to
 * cross-origin pages either, so a browser on another origin never gets one to send. Native apps
 * (no CORS) and same-origin pages do.
 *
 * Pure module: `fetch` is injected, so `node --test` can run it with a fake.
 */

export const FETCH_TIMEOUT_MS = 10_000;

/** The request did not reach the server or the response never arrived (offline, DNS, TLS…). */
export class NetworkError extends Error {
  constructor(cause: unknown, subject = 'the market data') {
    super(`Could not reach ${subject}: ${cause instanceof Error ? cause.message : String(cause)}`);
    this.name = 'NetworkError';
  }
}

/** No complete response within the timeout. */
export class TimeoutError extends Error {
  readonly timeoutMs: number;

  constructor(timeoutMs: number, subject = 'The market data') {
    super(`${subject} did not arrive within ${Math.round(timeoutMs / 1000)} s`);
    this.name = 'TimeoutError';
    this.timeoutMs = timeoutMs;
  }
}

/** The server answered with a status other than 2xx. */
export class HttpStatusError extends Error {
  readonly status: number;

  constructor(status: number, subject = 'The market data') {
    super(`${subject} server answered HTTP ${status}`);
    this.name = 'HttpStatusError';
    this.status = status;
  }
}

/** The subset of a Fetch API response this module reads. */
export type FetchResponseLike = {
  ok: boolean;
  status: number;
  text(): Promise<string>;
  /** Read for `ETag`; optional so a fake can leave it out (then there is no ETag). */
  headers?: { get(name: string): string | null };
};

/** The subset of the Fetch API this module uses, so tests can pass a fake. */
export type FetchLike = (
  url: string,
  init: { signal: AbortSignal; cache?: 'no-cache' | 'no-store'; headers?: Record<string, string> },
) => Promise<FetchResponseLike>;

export type FetchJsonOptions = {
  fetch: FetchLike;
  url: string;
  timeoutMs?: number;
  /** What the errors call the data, e.g. "the fund data". */
  subject?: string;
  /** The error to throw when the body is not JSON (each feed's own invalid-data error). */
  invalidJson: () => Error;
  /**
   * The ETag of the copy the caller already has; sent as `If-None-Match` so the server can answer
   * HTTP 304 instead of the whole file. Only {@link fetchJsonConditional} reads it.
   */
  ifNoneMatch?: string | null;
};

/**
 * What {@link fetchJsonConditional} got: `not-modified` when the server confirmed the caller's copy
 * (HTTP 304; nothing was downloaded or parsed), else the body as served (`raw`, for a cache that
 * stores it as is) and parsed (`data`). `etag` is the server's ETag for that version, or `null`
 * when it sent none (or a browser can't read it).
 */
export type ConditionalFetchResult =
  | { kind: 'not-modified'; etag: string | null }
  | { kind: 'ok'; raw: string; data: unknown; etag: string | null };

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The response's ETag, or `null` when there is none or it can't be read. */
function etagOf(response: FetchResponseLike): string | null {
  try {
    const etag = response.headers?.get('etag');
    return typeof etag === 'string' && etag !== '' ? etag : null;
  } catch {
    return null;
  }
}

type Downloaded = { kind: 'not-modified'; etag: string | null } | { kind: 'ok'; body: string; etag: string | null };

/**
 * One GET with the timeout over the whole response, body included. HTTP 304 is `not-modified` only
 * when `ifNoneMatch` was sent; otherwise, like every other non-2xx status, it is an
 * {@link HttpStatusError}.
 */
async function download(
  fetch: FetchLike,
  url: string,
  timeoutMs: number,
  subject: string,
  ifNoneMatch: string | null,
): Promise<Downloaded> {
  const Subject = capitalize(subject);
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Rejects on timeout even if the fetch implementation ignores the abort signal.
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new TimeoutError(timeoutMs, Subject));
    }, timeoutMs);
  });

  const run = async (): Promise<Downloaded> => {
    let response: FetchResponseLike;
    try {
      response = await fetch(
        url,
        ifNoneMatch === null
          ? // `no-cache` revalidates with the server (ETag) instead of reusing a copy up to 10 min old.
            { signal: controller.signal, cache: 'no-cache', headers: { Accept: 'application/json' } }
          : // With our own `If-None-Match`, `no-store` keeps a browser's HTTP cache out of the way, so
            // a 304 reaches this code instead of being swapped for the browser's stored copy.
            {
              signal: controller.signal,
              cache: 'no-store',
              headers: { Accept: 'application/json', 'If-None-Match': ifNoneMatch },
            },
      );
    } catch (error) {
      if (controller.signal.aborted) throw new TimeoutError(timeoutMs, Subject);
      throw new NetworkError(error, subject);
    }
    if (response.status === 304 && ifNoneMatch !== null) {
      return { kind: 'not-modified', etag: etagOf(response) ?? ifNoneMatch };
    }
    if (!response.ok) throw new HttpStatusError(response.status, Subject);
    try {
      return { kind: 'ok', body: await response.text(), etag: etagOf(response) };
    } catch (error) {
      if (controller.signal.aborted) throw new TimeoutError(timeoutMs, Subject);
      throw new NetworkError(error, subject);
    }
  };

  try {
    return await Promise.race([run(), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function parseBody(body: string, invalidJson: () => Error): unknown {
  try {
    return JSON.parse(body);
  } catch {
    throw invalidJson();
  }
}

/**
 * Downloads `url` and parses it as JSON. The timeout covers the whole response, body included.
 *
 * @throws {NetworkError | TimeoutError | HttpStatusError} or `invalidJson()`'s error.
 */
export async function fetchJson({
  fetch,
  url,
  timeoutMs = FETCH_TIMEOUT_MS,
  subject = 'the market data',
  invalidJson,
}: FetchJsonOptions): Promise<unknown> {
  const downloaded = await download(fetch, url, timeoutMs, subject, null);
  // Without `If-None-Match` a 304 is an HttpStatusError, so this is always a body.
  return parseBody((downloaded as Extract<Downloaded, { kind: 'ok' }>).body, invalidJson);
}

/**
 * {@link fetchJson} that revalidates the caller's copy: with `ifNoneMatch` it sends `If-None-Match`,
 * and an HTTP 304 answer returns `not-modified` at once, without reading or parsing a body. Any
 * other 2xx answer is read and parsed, and returned with the body as served and the new ETag.
 *
 * @throws {NetworkError | TimeoutError | HttpStatusError} or `invalidJson()`'s error.
 */
export async function fetchJsonConditional({
  fetch,
  url,
  timeoutMs = FETCH_TIMEOUT_MS,
  subject = 'the market data',
  invalidJson,
  ifNoneMatch,
}: FetchJsonOptions): Promise<ConditionalFetchResult> {
  const tag = typeof ifNoneMatch === 'string' && ifNoneMatch !== '' ? ifNoneMatch : null;
  const downloaded = await download(fetch, url, timeoutMs, subject, tag);
  if (downloaded.kind === 'not-modified') return downloaded;
  return { kind: 'ok', raw: downloaded.body, data: parseBody(downloaded.body, invalidJson), etag: downloaded.etag };
}
