/**
 * Live market data for every screen: the cached snapshot on the first frame, then a background
 * refresh, a refresh on demand (pull to refresh, retry) and one each time the app comes back to the
 * foreground.
 *
 * `MarketProvider` holds that state once, in the root layout, so the board and the contract detail
 * screen share one snapshot and one refresh at a time; `useMarket()` reads it. The shown age ("12
 * min ago") comes from the shared clock in `useNow.ts`, read only by the freshness banners, so a
 * clock tick never re-renders the provider or every screen under it.
 *
 * On iOS with the native engine (`modules/vade-native`) the cache is the engine's saved feed, which
 * it has already parsed: the first frame reads the snapshot synchronously, with no `JSON.parse` in
 * JavaScript. The first refresh takes the download the app started at launch, before JavaScript
 * ran, and later ones are conditional GETs off the JavaScript thread; the engine parses and saves
 * what they download, so JavaScript parses a body only when the engine couldn't (to report the same
 * error the web would). Elsewhere (the web) the cache is `localStorage` through `data/sync-store.ts`
 * and the refresh is `fetch` with `If-None-Match`.
 *
 * The view is rebuilt only when what it shows changes: a refresh starting or ending (or an HTTP 304)
 * while a snapshot is on screen leaves it, and every screen reading it, as it was.
 *
 * The rules live in the pure modules (`data/market/load.ts`, `lib/market-state.ts`) and the shared
 * `useFeed`; this module only wires them to the platform.
 */

import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { AppState } from 'react-native';

import {
  CACHE_KEY as MARKET_CACHE_KEY,
  isOlderSnapshot,
  parseCachedMarketEntry,
  type CachedMarketEntry,
} from '../data/market/cache.ts';
import { FETCH_TIMEOUT_MS, HttpStatusError, MARKET_URL, NetworkError, TimeoutError } from '../data/market/fetch.ts';
import { loadCachedMarket, refreshMarketWithEtag, toMarketLoadError, type MarketLoadError } from '../data/market/load.ts';
import { InvalidMarketDataError, parseMarketSnapshot, type MarketSnapshot } from '../data/market/schema.ts';
import { getSyncString, isSyncStoreAvailable, syncAsyncStorageAdapter, vadeNative } from '../data/sync-store';
import { initialMarketState, marketReducer, marketViewOf, type MarketView } from '../lib/market-state.ts';
import type { VadeNativeModule } from '../../modules/vade-native/src/VadeNative.types.ts';
import { useFeed, type FeedRefreshContext, type FeedRefreshOutcome, type FeedSource } from './useFeed.ts';
import { bumpNow } from './useNow.ts';

type MarketRefreshOutcome = FeedRefreshOutcome<MarketSnapshot, MarketLoadError>;

/** The engine's download result: the snapshot it parsed (and saved), or the body it couldn't parse. */
type MarketFetchResult = Awaited<ReturnType<VadeNativeModule['fetchMarket']>>;

/** The saved feed, read synchronously. `null` when nothing usable is saved (or it can't be read). Never throws. */
function loadCachedMarketSync(): CachedMarketEntry | null {
  const native = vadeNative;
  if (native !== null) {
    // The snapshot the engine parsed when it saved the feed: nothing to parse here.
    try {
      const saved = native.getMarketSnapshotSync?.();
      if (saved != null) {
        return {
          snapshot: saved.snapshot as MarketSnapshot,
          savedAt: saved.savedAt ?? new Date().toISOString(),
          etag: saved.etag,
        };
      }
    } catch {
      // Read the saved body instead.
    }
    // A feed the engine saved but couldn't parse: the body as served, read as the web reads it.
    try {
      const cached = native.getMarketCacheSync();
      if (cached !== null) {
        return {
          snapshot: parseMarketSnapshot(JSON.parse(cached.rawJson)),
          savedAt: cached.savedAt ?? new Date().toISOString(),
          etag: cached.etag,
        };
      }
    } catch {
      // Unreadable, or in a schema this app no longer reads: try the older entry, else no cache.
    }
  }
  // The web's `localStorage`, or on iOS the entry an earlier version saved with AsyncStorage (the
  // engine imported it), until the engine has a feed of its own.
  const text = getSyncString(MARKET_CACHE_KEY);
  return text === null ? null : parseCachedMarketEntry(text);
}

/** Whether the native refresh has taken the launch download yet; only the first refresh may. */
let earlyFetchConsumed = false;
/** Whether the entry an earlier version saved has been removed, once the engine saved a feed. */
let legacyCacheRemoved = false;

/** Removes the entry an earlier version saved with AsyncStorage, once the engine has a feed of its own. */
function removeLegacyMarketCache(native: VadeNativeModule): void {
  if (legacyCacheRemoved) return;
  legacyCacheRemoved = true;
  try {
    native.removeSync(MARKET_CACHE_KEY);
  } catch {
    // It stays saved, unread.
  }
}

/** The body the engine couldn't parse, read as the web reads it: the same snapshot, or the same error. */
function parseMarketBody(body: string): MarketSnapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    throw new InvalidMarketDataError('$', 'the response is not valid JSON');
  }
  return parseMarketSnapshot(raw);
}

/** A native download's result as a refresh outcome. */
function marketOutcomeOf(result: MarketFetchResult, shown: MarketSnapshot | null): MarketRefreshOutcome {
  switch (result.kind) {
    case 'not-modified':
      return { ok: true, notModified: true, etag: result.etag };
    case 'http-error':
      return { ok: false, error: new HttpStatusError(result.status, 'The market data') };
    case 'timeout':
      return { ok: false, error: new TimeoutError(FETCH_TIMEOUT_MS, 'The market data') };
    case 'network-error':
      return { ok: false, error: new NetworkError(new Error(result.message), 'the market data') };
    case 'ok': {
      const native = vadeNative;
      if (result.parsed) {
        // Parsed and saved (unless the shown copy is newer) by the engine.
        const snapshot = result.snapshot as MarketSnapshot;
        if (native !== null && (shown === null || !isOlderSnapshot(snapshot, shown))) removeLegacyMarketCache(native);
        return { ok: true, snapshot, etag: result.etag };
      }
      let snapshot: MarketSnapshot;
      try {
        snapshot = parseMarketBody(result.body);
      } catch (error) {
        // `UnsupportedSchemaError`, `InvalidMarketDataError`: exactly what the web reports.
        return { ok: false, error: toMarketLoadError(error) };
      }
      // The engine couldn't read a body this app can: save it as served, unless the shown one is newer.
      if (native !== null && (shown === null || !isOlderSnapshot(snapshot, shown))) {
        try {
          native.saveMarketCacheSync?.(result.body, new Date().toISOString(), result.etag);
          removeLegacyMarketCache(native);
        } catch {
          // Shown, just not saved for the next launch.
        }
      }
      return { ok: true, snapshot, etag: result.etag };
    }
  }
}

async function refreshMarketNative(context: FeedRefreshContext<MarketSnapshot>): Promise<MarketRefreshOutcome> {
  const native = vadeNative;
  if (native === null) return refreshMarketWeb(context);
  try {
    let result: MarketFetchResult;
    if (!earlyFetchConsumed) {
      earlyFetchConsumed = true;
      // The download started at launch, conditional on the saved feed's ETag; a 304 means the saved
      // feed (the one on screen) is current.
      result = await native.consumeEarlyMarketFetch(MARKET_URL, FETCH_TIMEOUT_MS);
    } else {
      // The shown snapshot's time, so the engine saves only a feed at least as new.
      result = await native.fetchMarket(MARKET_URL, context.etag, context.snapshot?.generatedAt ?? null, FETCH_TIMEOUT_MS);
    }
    return marketOutcomeOf(result, context.snapshot);
  } catch (error) {
    return { ok: false, error: toMarketLoadError(error) };
  }
}

function refreshMarketWeb(context: FeedRefreshContext<MarketSnapshot>): Promise<MarketRefreshOutcome> {
  return refreshMarketWithEtag(
    { fetch: (url, init) => fetch(url, init), storage: syncAsyncStorageAdapter },
    {
      ifNoneMatch: context.etag ?? undefined,
      // With a synchronous store and nothing shown, the cache was read and held nothing usable;
      // without one, leave it out so saving reads the cache to compare.
      knownGeneratedAt: context.snapshot?.generatedAt ?? (isSyncStoreAvailable() ? null : undefined),
    },
  );
}

const marketFeed: FeedSource<MarketSnapshot, MarketLoadError> = {
  reducer: marketReducer,
  initialState: initialMarketState,
  loadCachedSync: loadCachedMarketSync,
  loadCached: () => loadCachedMarket({ storage: syncAsyncStorageAdapter }),
  refresh: (context) => (vadeNative !== null ? refreshMarketNative(context) : refreshMarketWeb(context)),
};

export type UseMarket = {
  view: MarketView;
  /** Starts a refresh, or joins the one already running; resolves when it ends. Never rejects. */
  refresh: () => Promise<void>;
};

function useMarketSource(): UseMarket {
  const { state, refresh } = useFeed(marketFeed);

  // Back from the background: show the age for now, and refresh.
  useEffect(() => {
    let wasInBackground = false;
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'background') {
        wasInBackground = true;
      } else if (next === 'active' && wasInBackground) {
        wasInBackground = false;
        bumpNow();
        void refresh();
      }
    });
    return () => subscription.remove();
  }, [refresh]);

  // `refreshing` matters only while nothing is shown (the loading screen); with a snapshot on screen,
  // a refresh starting or a 304 keeps the same view, so no screen re-renders for it.
  const { snapshot, cacheRead, error } = state;
  const loadingRefresh = snapshot === null && state.refreshing;
  const view = useMemo(
    () => marketViewOf({ snapshot, cacheRead, error, refreshing: loadingRefresh }),
    [snapshot, cacheRead, loadingRefresh, error],
  );
  return useMemo(() => ({ view, refresh }), [view, refresh]);
}

const MarketContext = createContext<UseMarket | null>(null);

/** Loads and refreshes market data once for every screen under it; mount it in the root layout. */
export function MarketProvider({ children }: { children: ReactNode }) {
  const market = useMarketSource();
  return <MarketContext.Provider value={market}>{children}</MarketContext.Provider>;
}

/** The shared market data. Must be called under {@link MarketProvider}. */
export function useMarket(): UseMarket {
  const market = useContext(MarketContext);
  if (market === null) throw new Error('useMarket must be used under <MarketProvider>');
  return market;
}
