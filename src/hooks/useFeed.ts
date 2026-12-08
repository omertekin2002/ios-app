/**
 * One feed's live state: the cached snapshot first, then a background refresh, and a refresh on
 * demand (pull to refresh, retry) that joins the one already running.
 *
 * The rules live in the pure modules (`lib/load-state.ts` and each feed's `load.ts`); this hook only
 * runs them. `source` must be a module-level constant, so the launch runs once.
 *
 * Where the store is synchronous (`data/sync-store.ts`), the cache is read while the first render
 * is built, so the first frame already shows the saved snapshot (or knows there is none) instead of
 * a loading screen. Otherwise the cache read and the refresh start together, never one after the
 * other; the reducer keeps whichever snapshot is newer, so a late cache read never hides fresher
 * data.
 *
 * Each refresh is told the shown snapshot and its ETag, so it can ask the server "changed since?"
 * and get HTTP 304 (nothing downloaded, parsed or saved) when it did not. An ETag always belongs to
 * a copy at most as new as the shown one, so a 304 can never keep an older copy on screen.
 *
 * While `enabled` is false nothing is read or fetched; the launch runs once it turns true. A cache
 * not read while rendering is read in a layout effect, so a screen that turns the feed on gets the
 * saved snapshot before it first paints. The first refresh always starts in a passive effect, after
 * the first frame is painted, so starting it (and the state change it dispatches) never delays it.
 */

import { useCallback, useEffect, useLayoutEffect, useReducer, useRef } from 'react';

import { isSyncStoreAvailable } from '../data/sync-store';
import { initialLoadStateFrom, type LoadReducer, type LoadState } from '../lib/load-state.ts';
import { bumpNow } from './useNow.ts';

/** A cache entry as a feed reads it; `etag` is the server's ETag for the saved copy, when known. */
export type CachedFeedEntry<Snapshot> = { snapshot: Snapshot; savedAt: string; etag?: string | null };

/** What the refresh needs to know about the shown copy. */
export type FeedRefreshContext<Snapshot> = {
  /** The snapshot on screen, or `null` with none yet. */
  snapshot: Snapshot | null;
  /** The ETag of the snapshot on screen (or of an older copy), or `null` when unknown. */
  etag: string | null;
};

export type FeedRefreshOutcome<Snapshot, LoadError> =
  /** HTTP 304: the shown snapshot is current. `etag` is the server's (or `null` to keep the known one). */
  | { ok: true; notModified: true; etag: string | null }
  | { ok: true; notModified?: false; snapshot: Snapshot; etag?: string | null }
  | { ok: false; error: LoadError };

export type FeedSource<Snapshot, LoadError> = {
  reducer: LoadReducer<Snapshot, LoadError>;
  initialState: LoadState<Snapshot, LoadError>;
  /**
   * Reads the offline cache synchronously, where the store allows it (`isSyncStoreAvailable()`);
   * there, `null` means nothing usable is saved. Never throws.
   */
  loadCachedSync?: () => CachedFeedEntry<Snapshot> | null;
  /** Reads the offline cache. Never rejects. */
  loadCached: () => Promise<CachedFeedEntry<Snapshot> | null>;
  /** Fetches (conditionally, given the shown copy's ETag) and caches the live snapshot. Never rejects. */
  refresh: (context: FeedRefreshContext<Snapshot>) => Promise<FeedRefreshOutcome<Snapshot, LoadError>>;
};

/**
 * The cache read synchronously: the entry, `null` when the store says nothing usable is saved, or
 * `undefined` when it can't be read synchronously (read it asynchronously instead).
 */
function readCacheSync<Snapshot, LoadError>(
  source: FeedSource<Snapshot, LoadError>,
): CachedFeedEntry<Snapshot> | null | undefined {
  if (source.loadCachedSync === undefined || !isSyncStoreAvailable()) return undefined;
  try {
    return source.loadCachedSync();
  } catch {
    // A source that broke its "never throws" promise: read the cache the slow way.
    return undefined;
  }
}

export function useFeed<Snapshot, LoadError>(
  source: FeedSource<Snapshot, LoadError>,
  enabled = true,
): { state: LoadState<Snapshot, LoadError>; refresh: () => Promise<void> } {
  /** The shown snapshot's ETag (or an older copy's), sent as `If-None-Match`. */
  const etagRef = useRef<string | null>(null);
  /** The snapshot on screen, for the refresh's context; follows `state.snapshot`. */
  const snapshotRef = useRef<Snapshot | null>(null);
  /** The cache has been read (synchronously or not). */
  const hydratedRef = useRef(false);
  /** A refresh has answered, so its ETag wins over a cache entry's that lands later. */
  const networkAnsweredRef = useRef(false);
  /** The cache read the launch needs has started (or wasn't needed). */
  const cacheRequestedRef = useRef(false);
  /** The first refresh has started. */
  const launchedRef = useRef(false);
  const inFlight = useRef<Promise<void> | null>(null);

  /** Takes a cache entry's ETag and snapshot, unless a refresh already gave newer ones. */
  const adoptCache = (cached: CachedFeedEntry<Snapshot> | null): void => {
    hydratedRef.current = true;
    if (cached === null) return;
    if (!networkAnsweredRef.current) etagRef.current = cached.etag ?? null;
    if (snapshotRef.current === null) snapshotRef.current = cached.snapshot;
  };

  const [state, dispatch] = useReducer(source.reducer, undefined, (): LoadState<Snapshot, LoadError> => {
    if (!enabled) return source.initialState;
    const cached = readCacheSync(source);
    if (cached === undefined) return source.initialState;
    adoptCache(cached);
    return initialLoadStateFrom<Snapshot, LoadError>(cached);
  });

  // Follow the shown snapshot (the reducer may keep an older refresh's result off screen).
  useLayoutEffect(() => {
    snapshotRef.current = state.snapshot;
  }, [state.snapshot]);

  const refresh = useCallback((): Promise<void> => {
    if (inFlight.current !== null) return inFlight.current;
    dispatch({ type: 'refresh-started' });
    const run = (async () => {
      try {
        let outcome = await source.refresh({ snapshot: snapshotRef.current, etag: etagRef.current });
        if (outcome.ok && outcome.notModified === true && snapshotRef.current === null) {
          // "Not modified" with nothing on screen (a saved copy this app couldn't read, whose ETag a
          // native download sent on its own) would leave a loading screen: download it whole.
          outcome = await source.refresh({ snapshot: null, etag: null });
        }
        if (!outcome.ok) {
          dispatch({ type: 'refresh-failed', error: outcome.error });
        } else if (outcome.notModified === true) {
          networkAnsweredRef.current = true;
          if (outcome.etag !== null) etagRef.current = outcome.etag;
          dispatch({ type: 'refresh-not-modified' });
        } else {
          networkAnsweredRef.current = true;
          etagRef.current = outcome.etag ?? null;
          dispatch({ type: 'refresh-succeeded', snapshot: outcome.snapshot });
        }
      } finally {
        // Even if a source broke its "never rejects" promise, the next refresh must be able to run.
        inFlight.current = null;
        // The shown age ("12 min ago") is computed for the moment the refresh ended.
        bumpNow();
      }
    })();
    inFlight.current = run;
    return run;
  }, [source]);

  // A feed turned on after its first render (or whose cache couldn't be read while rendering): read
  // the cache now, before paint. A cache read while rendering needs nothing here.
  useLayoutEffect(() => {
    if (!enabled || cacheRequestedRef.current) return;
    cacheRequestedRef.current = true;
    if (hydratedRef.current) return;
    const cached = readCacheSync(source);
    if (cached !== undefined) {
      adoptCache(cached);
      dispatch({ type: 'cache-read', cached });
      return;
    }
    void source.loadCached().then(
      (entry) => {
        adoptCache(entry);
        dispatch({ type: 'cache-read', cached: entry });
      },
      () => {
        adoptCache(null);
        dispatch({ type: 'cache-read', cached: null });
      },
    );
    // `adoptCache` only touches refs, and `source` is a module-level constant, so this runs once.
  }, [source, enabled]);

  // The first refresh, after the first frame is painted.
  useEffect(() => {
    if (!enabled || launchedRef.current) return;
    launchedRef.current = true;
    void refresh();
  }, [refresh, enabled]);

  return { state, refresh };
}
