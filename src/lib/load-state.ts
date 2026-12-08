/**
 * The load state every feed screen shares: a reducer over cache and refresh results.
 *
 * Rules: the cache shows at once; a fetched snapshot replaces it only when it is newer (one with the
 * same timestamp keeps the shown object, so nothing derived from it is rebuilt); a refresh the
 * server answered with "not modified" (HTTP 304) keeps it too; a failed refresh keeps whatever is
 * shown and reports the error. Each screen derives its own view from it (`market-state.ts` for the
 * board, `funds.ts` for the Funds tab).
 *
 * Pure module: no React Native imports, so `node --test` can run it directly.
 */

import { NetworkError, TimeoutError } from '../data/http.ts';

export type LoadState<Snapshot, LoadError> = {
  snapshot: Snapshot | null;
  /** The cache has been read (whether or not it held anything). */
  cacheRead: boolean;
  refreshing: boolean;
  /** The last refresh's error; cleared by a successful refresh. */
  error: LoadError | null;
};

export type LoadAction<Snapshot, LoadError> =
  | { type: 'cache-read'; cached: { snapshot: Snapshot; savedAt: string } | null }
  | { type: 'refresh-started' }
  | { type: 'refresh-succeeded'; snapshot: Snapshot }
  /** The server said the shown snapshot is still current (HTTP 304): keep it, clear the error. */
  | { type: 'refresh-not-modified' }
  | { type: 'refresh-failed'; error: LoadError };

export const initialLoadState: LoadState<never, never> = {
  snapshot: null,
  cacheRead: false,
  refreshing: false,
  error: null,
};

/**
 * The state for a cache that was already read synchronously (e.g. from a store hydrated before the
 * first render), so the first frame shows the saved snapshot instead of a loading screen. `null`
 * means the cache was read and held nothing.
 */
export function initialLoadStateFrom<Snapshot, LoadError>(
  cached: { snapshot: Snapshot; savedAt: string } | null,
): LoadState<Snapshot, LoadError> {
  return { snapshot: cached?.snapshot ?? null, cacheRead: true, refreshing: false, error: null };
}

export type LoadReducer<Snapshot, LoadError> = (
  state: LoadState<Snapshot, LoadError>,
  action: LoadAction<Snapshot, LoadError>,
) => LoadState<Snapshot, LoadError>;

/**
 * A reducer for one feed. `isOlder(a, b)` is true when snapshot `a` was published strictly before
 * `b` (both feeds' readers reject a timestamp `Date.parse` can't read, so two snapshots always
 * compare).
 */
export function createLoadReducer<Snapshot, LoadError>(
  isOlder: (candidate: Snapshot, current: Snapshot) => boolean,
): LoadReducer<Snapshot, LoadError> {
  /**
   * For `cache-read`: `current` wins ties so a late cache read with the same timestamp never
   * replaces the snapshot already on screen.
   */
  const newerFromCache = (current: Snapshot | null, candidate: Snapshot): Snapshot =>
    current === null || isOlder(current, candidate) ? candidate : current;

  /**
   * For `refresh-succeeded`: a fresh 200 response replaces `current` unless it is strictly older
   * (unchanged responses are kept via `refresh-not-modified` on HTTP 304 or identical raw bodies).
   */
  const newerFromRefresh = (current: Snapshot | null, candidate: Snapshot): Snapshot =>
    current === null || !isOlder(candidate, current) ? candidate : current;

  return (state, action) => {
    switch (action.type) {
      case 'cache-read':
        return {
          ...state,
          cacheRead: true,
          snapshot: action.cached === null ? state.snapshot : newerFromCache(state.snapshot, action.cached.snapshot),
        };
      case 'refresh-started':
        return { ...state, refreshing: true };
      case 'refresh-succeeded':
        return { ...state, refreshing: false, error: null, snapshot: newerFromRefresh(state.snapshot, action.snapshot) };
      case 'refresh-not-modified':
        if (!state.refreshing && state.error === null) return state;
        return { ...state, refreshing: false, error: null };
      case 'refresh-failed':
        return { ...state, refreshing: false, error: action.error };
    }
  };
}

export const OFFLINE_NOTICE = 'Offline, showing saved data.';
export const REFRESH_FAILED_NOTICE = "Couldn't refresh, showing saved data.";

/** The device could not reach the server (as opposed to a bad answer). */
export function isOfflineError(error: unknown): boolean {
  return error instanceof NetworkError || error instanceof TimeoutError;
}
