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
 * On iOS with the native engine (`modules/vade-native`) the cache is the engine's saved feed (read
 * synchronously), the first refresh takes the download the app started at launch, before JavaScript
 * ran, and later ones are conditional GETs off the JavaScript thread. Elsewhere (the web) the cache
 * is `localStorage` through `data/sync-store.ts` and the refresh is `fetch` with `If-None-Match`.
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
import type { FetchResult } from '../../modules/vade-native/src/VadeNative.types.ts';
import { useFeed, type FeedRefreshContext, type FeedRefreshOutcome, type FeedSource } from './useFeed.ts';
import { bumpNow } from './useNow.ts';

type MarketRefreshOutcome = FeedRefreshOutcome<MarketSnapshot, MarketLoadError>;

/** The saved feed, read synchronously. `null` when nothing usable is saved (or it can't be read). Never throws. */
function loadCachedMarketSync(): CachedMarketEntry | null {
  const native = vadeNative;
  if (native !== null) {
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

/** A native download's result as a refresh outcome, saving a new feed unless the shown one is newer. */
function marketOutcomeOf(result: FetchResult, shown: MarketSnapshot | null): MarketRefreshOutcome {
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
      let snapshot: MarketSnapshot;
      try {
        let raw: unknown;
        try {
          raw = JSON.parse(result.body);
        } catch {
          throw new InvalidMarketDataError('$', 'the response is not valid JSON');
        }
        snapshot = parseMarketSnapshot(raw);
      } catch (error) {
        return { ok: false, error: toMarketLoadError(error) };
      }
      if (vadeNative !== null && (shown === null || !isOlderSnapshot(snapshot, shown))) {
        try {
          vadeNative.saveMarketCacheSync(result.body, new Date().toISOString(), result.etag);
          if (!legacyCacheRemoved) {
            legacyCacheRemoved = true;
            vadeNative.removeSync(MARKET_CACHE_KEY);
          }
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
    let result: FetchResult;
    if (!earlyFetchConsumed) {
      earlyFetchConsumed = true;
      // The download started at launch, conditional on the saved feed's ETag; a 304 means the saved
      // feed (the one on screen) is current.
      result = await native.consumeEarlyMarketFetch(MARKET_URL, FETCH_TIMEOUT_MS);
    } else {
      result = await native.fetchConditional(MARKET_URL, context.etag, FETCH_TIMEOUT_MS);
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

  const view = useMemo(() => marketViewOf(state), [state]);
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
