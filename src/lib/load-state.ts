/**
 * The load state every feed screen shares: a reducer over cache and refresh results.
 *
 * Rules: the cache shows at once; a fetched snapshot replaces it unless it is older; a failed
 * refresh keeps whatever is shown and reports the error. Each screen derives its own view from it
 * (`market-state.ts` for the board, `funds.ts` for the Funds tab).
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
  | { type: 'refresh-failed'; error: LoadError };

export const initialLoadState: LoadState<never, never> = {
  snapshot: null,
  cacheRead: false,
  refreshing: false,
  error: null,
};

export type LoadReducer<Snapshot, LoadError> = (
  state: LoadState<Snapshot, LoadError>,
  action: LoadAction<Snapshot, LoadError>,
) => LoadState<Snapshot, LoadError>;

/** A reducer for one feed; `isOlder(candidate, current)` says when a snapshot must not replace another. */
export function createLoadReducer<Snapshot, LoadError>(
  isOlder: (candidate: Snapshot, current: Snapshot) => boolean,
): LoadReducer<Snapshot, LoadError> {
  /** The newer of the two; `current` wins ties so the shown data does not flicker. */
  const newer = (current: Snapshot | null, candidate: Snapshot): Snapshot =>
    current === null || !isOlder(candidate, current) ? candidate : current;

  return (state, action) => {
    switch (action.type) {
      case 'cache-read':
        return {
          ...state,
          cacheRead: true,
          snapshot: action.cached === null ? state.snapshot : newer(state.snapshot, action.cached.snapshot),
        };
      case 'refresh-started':
        return { ...state, refreshing: true };
      case 'refresh-succeeded':
        return { ...state, refreshing: false, error: null, snapshot: newer(state.snapshot, action.snapshot) };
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
