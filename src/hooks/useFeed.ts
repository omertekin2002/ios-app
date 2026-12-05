/**
 * One feed's live state: the cached snapshot first, then a background refresh, and a refresh on
 * demand (pull to refresh, retry) that joins the one already running.
 *
 * The rules live in the pure modules (`lib/load-state.ts` and each feed's `load.ts`); this hook only
 * runs them. `source` must be a module-level constant, so the launch effect runs once.
 * While `enabled` is false nothing is read or fetched; the launch effect runs once it turns true
 * (the funds feed waits for the Funds tab or a fund link).
 */

import { useCallback, useEffect, useReducer, useRef } from 'react';

import type { LoadReducer, LoadState } from '../lib/load-state.ts';

export type FeedSource<Snapshot, LoadError> = {
  reducer: LoadReducer<Snapshot, LoadError>;
  initialState: LoadState<Snapshot, LoadError>;
  /** Reads the offline cache. Never rejects. */
  loadCached: () => Promise<{ snapshot: Snapshot; savedAt: string } | null>;
  /** Fetches and caches the live snapshot. Never rejects. */
  refresh: () => Promise<{ ok: true; snapshot: Snapshot } | { ok: false; error: LoadError }>;
};

export function useFeed<Snapshot, LoadError>(
  source: FeedSource<Snapshot, LoadError>,
  enabled = true,
): { state: LoadState<Snapshot, LoadError>; refresh: () => Promise<void> } {
  const [state, dispatch] = useReducer(source.reducer, source.initialState);
  const inFlight = useRef<Promise<void> | null>(null);

  const refresh = useCallback((): Promise<void> => {
    if (inFlight.current !== null) return inFlight.current;
    dispatch({ type: 'refresh-started' });
    const run = source.refresh().then((outcome) => {
      dispatch(
        outcome.ok
          ? { type: 'refresh-succeeded', snapshot: outcome.snapshot }
          : { type: 'refresh-failed', error: outcome.error },
      );
      inFlight.current = null;
    });
    inFlight.current = run;
    return run;
  }, [source]);

  // The cache before the network.
  useEffect(() => {
    if (!enabled) return;
    let mounted = true;
    void source.loadCached().then((cached) => {
      if (!mounted) return;
      dispatch({ type: 'cache-read', cached });
      void refresh();
    });
    return () => {
      mounted = false;
    };
  }, [source, refresh, enabled]);

  return { state, refresh };
}
