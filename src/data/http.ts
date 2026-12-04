/**
 * The download every feed shares: a GET with a timeout over the whole response, and the three typed
 * transport errors ({@link NetworkError}, {@link TimeoutError}, {@link HttpStatusError}).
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

/** The subset of the Fetch API this module uses, so tests can pass a fake. */
export type FetchLike = (
  url: string,
  init: { signal: AbortSignal; cache?: 'no-cache'; headers?: Record<string, string> },
) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

export type FetchJsonOptions = {
  fetch: FetchLike;
  url: string;
  timeoutMs?: number;
  /** What the errors call the data, e.g. "the fund data". */
  subject?: string;
  /** The error to throw when the body is not JSON (each feed's own invalid-data error). */
  invalidJson: () => Error;
};

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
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
      if (controller.signal.aborted) throw new TimeoutError(timeoutMs, Subject);
      throw new NetworkError(error, subject);
    }
    if (!response.ok) throw new HttpStatusError(response.status, Subject);
    try {
      return await response.text();
    } catch (error) {
      if (controller.signal.aborted) throw new TimeoutError(timeoutMs, Subject);
      throw new NetworkError(error, subject);
    }
  };

  let body: string;
  try {
    body = await Promise.race([download(), timeout]);
  } finally {
    clearTimeout(timer);
  }

  try {
    return JSON.parse(body);
  } catch {
    throw invalidJson();
  }
}
