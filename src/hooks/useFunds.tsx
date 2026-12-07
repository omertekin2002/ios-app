/**
 * fund-returns' `funds.json` for every funds screen: the cached copy before the screen first paints,
 * then a background refresh, a refresh on demand (pull to refresh, retry) and one each time the app
 * comes back to the foreground.
 *
 * `FundsProvider` holds that state once, in the root layout, so the Funds tab and the fund detail
 * screen share one snapshot and one refresh at a time; `useFunds()` reads it. The provider starts
 * idle: the cache is not read and the 1.7 MB file is not downloaded until a screen first calls
 * `useFunds()` (the Funds tab, or a fund link), so using only the board never touches it. That call
 * starts the feed in a layout effect, so the saved list (where the store is synchronous) is on the
 * screen's first frame. Once loaded it stays loaded, and only then does a return to the foreground
 * refresh it (an app left open overnight picks up the morning file). The shown age comes from the
 * shared clock in `useNow.ts`, read only by the freshness banners.
 *
 * On iOS with the native engine (`modules/vade-native`) the cache is the engine's funds index: the
 * file without its 139,000 prices (a few milliseconds to read), with each fund's prices read from a
 * memory-mapped file the first time its chart needs them. The refresh downloads and indexes the file
 * off the JavaScript thread, and an HTTP 304 costs no download, parse or write. Elsewhere (the web)
 * the cache is `localStorage` through `data/sync-store.ts` and the refresh is `fetch` with
 * `If-None-Match`.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { AppState } from 'react-native';

import { FUNDS_CACHE_KEY, parseCachedFundsEntry, type CachedFundsEntry } from '../data/funds/cache.ts';
import { FUNDS_URL } from '../data/funds/fetch.ts';
import { loadCachedFunds, refreshFundsWithEtag, toFundsLoadError, type FundsLoadError } from '../data/funds/load.ts';
import {
  InvalidFundsDataError,
  parseFundsIndexSnapshot,
  parseFundsSnapshot,
  type FundPriceLoader,
  type FundsSnapshot,
} from '../data/funds/schema.ts';
import { FETCH_TIMEOUT_MS, HttpStatusError, NetworkError, TimeoutError } from '../data/http.ts';
import { getSyncString, isSyncStoreAvailable, syncAsyncStorageAdapter, vadeNative } from '../data/sync-store';
import { fundsReducer, fundsViewOf, initialFundsState, type FundsView } from '../lib/funds.ts';
import type { FundsIndexResult } from '../../modules/vade-native/src/VadeNative.types.ts';
import { useFeed, type FeedRefreshContext, type FeedRefreshOutcome, type FeedSource } from './useFeed.ts';
import { bumpNow } from './useNow.ts';

type FundsRefreshOutcome = FeedRefreshOutcome<FundsSnapshot, FundsLoadError>;

/**
 * The `fetchedAt` of the index the engine has saved, as far as this session knows: the prices file
 * matches that index, so a snapshot read from another index must not read its prices from it.
 */
let nativeIndexFetchedAt: string | null = null;

/** Snapshots read from the engine's saved index, whose ETag the engine can revalidate. */
const nativeIndexed = new WeakSet<FundsSnapshot>();

/** Whether the entry an earlier version saved with AsyncStorage has been removed, once the engine saved an index. */
let legacyCacheRemoved = false;

/**
 * A snapshot from the index the engine has just saved (or read at launch), each fund's prices read
 * on demand from the engine's prices file, which belongs to that index: once the engine saves a
 * newer one, a fund of this snapshot reads no prices rather than prices dated by the other file.
 * Throws as the reader does.
 */
function snapshotFromSavedIndex(indexJson: string): FundsSnapshot {
  const native = vadeNative;
  let own: string | null = null;
  const loader: FundPriceLoader | null =
    native === null
      ? null
      : (code) => (own !== null && nativeIndexFetchedAt === own ? native.getFundPricesSync(code) : null);
  const snapshot = parseFundsIndexSnapshot(indexJson, loader);
  own = snapshot.fetchedAt;
  nativeIndexFetchedAt = snapshot.fetchedAt;
  nativeIndexed.add(snapshot);
  return snapshot;
}

/** The saved funds, read synchronously. `null` when nothing usable is saved (or it can't be read). Never throws. */
function loadCachedFundsSync(): CachedFundsEntry | null {
  const native = vadeNative;
  if (native !== null) {
    try {
      const cached = native.getCachedFundsIndexSync();
      if (cached !== null) {
        const snapshot = snapshotFromSavedIndex(cached.indexJson);
        return { snapshot, savedAt: cached.savedAt ?? new Date().toISOString(), etag: cached.etag };
      }
    } catch {
      // Unreadable: try the older entry, else no cache.
    }
  }
  // The web's `localStorage`, or on iOS the entry an earlier version saved with AsyncStorage (the
  // engine imported it), until the engine has an index of its own.
  const text = getSyncString(FUNDS_CACHE_KEY);
  return text === null ? null : parseCachedFundsEntry(text);
}

/** The engine's download-and-index result as a refresh outcome. */
function fundsOutcomeOf(result: FundsIndexResult): FundsRefreshOutcome {
  switch (result.kind) {
    case 'not-modified':
      return { ok: true, notModified: true, etag: result.etag };
    case 'invalid-json':
      return { ok: false, error: new InvalidFundsDataError('$', 'the response is not valid JSON') };
    case 'http-error':
      return { ok: false, error: new HttpStatusError(result.status, 'The fund data') };
    case 'timeout':
      return { ok: false, error: new TimeoutError(FETCH_TIMEOUT_MS, 'The fund data') };
    case 'network-error':
      return { ok: false, error: new NetworkError(new Error(result.message), 'the fund data') };
    case 'ok':
      try {
        if (!result.indexed) {
          // Not the shape the reader expects: the body as served, so the reader names what's wrong.
          let raw: unknown;
          try {
            raw = JSON.parse(result.indexJson);
          } catch {
            throw new InvalidFundsDataError('$', 'the response is not valid JSON');
          }
          return { ok: true, snapshot: parseFundsSnapshot(raw), etag: result.etag };
        }
        if (!result.saved) {
          // A newer copy is shown or saved, so this one won't replace it on screen; its prices were
          // not kept, so it reads none.
          return { ok: true, snapshot: parseFundsIndexSnapshot(result.indexJson, null), etag: result.etag };
        }
        const snapshot = snapshotFromSavedIndex(result.indexJson);
        if (!legacyCacheRemoved && vadeNative !== null) {
          legacyCacheRemoved = true;
          // The 1.7 MB entry an earlier version saved is never read once the engine has an index.
          vadeNative.removeSync(FUNDS_CACHE_KEY);
        }
        return { ok: true, snapshot, etag: result.etag };
      } catch (error) {
        return { ok: false, error: toFundsLoadError(error) };
      }
  }
}

async function refreshFundsNative(context: FeedRefreshContext<FundsSnapshot>): Promise<FundsRefreshOutcome> {
  const native = vadeNative;
  if (native === null) return refreshFundsWeb(context);
  // Revalidate only a copy the engine has indexed: a 304 for the entry an earlier version saved
  // would keep the engine without an index of its own until the file changes.
  const shown = context.snapshot;
  const etag = shown !== null && nativeIndexed.has(shown) ? context.etag : null;
  try {
    const result = await native.fetchAndIndexFunds(FUNDS_URL, etag, shown?.fetchedAt ?? null, FETCH_TIMEOUT_MS);
    return fundsOutcomeOf(result);
  } catch (error) {
    return { ok: false, error: toFundsLoadError(error) };
  }
}

function refreshFundsWeb(context: FeedRefreshContext<FundsSnapshot>): Promise<FundsRefreshOutcome> {
  return refreshFundsWithEtag(
    { fetch: (url, init) => fetch(url, init), storage: syncAsyncStorageAdapter },
    {
      ifNoneMatch: context.etag ?? undefined,
      // With a synchronous store and nothing shown, the cache was read and held nothing usable;
      // without one, leave it out so saving reads the cache to compare.
      knownFetchedAt: context.snapshot?.fetchedAt ?? (isSyncStoreAvailable() ? null : undefined),
    },
  );
}

const fundsFeed: FeedSource<FundsSnapshot, FundsLoadError> = {
  reducer: fundsReducer,
  initialState: initialFundsState,
  loadCachedSync: loadCachedFundsSync,
  loadCached: () => loadCachedFunds({ storage: syncAsyncStorageAdapter }),
  refresh: (context) => (vadeNative !== null ? refreshFundsNative(context) : refreshFundsWeb(context)),
};

export type UseFunds = {
  view: FundsView;
  /** Starts a refresh, or joins the one already running; resolves when it ends. Never rejects. */
  refresh: () => Promise<void>;
};

type FundsContextValue = UseFunds & {
  /** Starts loading the feed; does nothing once started. */
  start: () => void;
};

const FundsContext = createContext<FundsContextValue | null>(null);

/** Holds the funds feed once for every screen under it; mount it in the root layout. Loads nothing until used. */
export function FundsProvider({ children }: { children: ReactNode }) {
  const [started, setStarted] = useState(false);
  const { state, refresh } = useFeed(fundsFeed, started);
  const start = useCallback(() => setStarted(true), []);

  // Back from the background: refresh, once the feed has started (never the first download).
  useEffect(() => {
    if (!started) return;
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
  }, [started, refresh]);

  const view = useMemo(() => fundsViewOf(state), [state]);
  const value = useMemo(() => ({ view, refresh, start }), [view, refresh, start]);
  return <FundsContext.Provider value={value}>{children}</FundsContext.Provider>;
}

/**
 * The shared fund data; the first call starts loading it. Must be called under {@link FundsProvider}.
 * It starts the feed in a layout effect, so the saved list replaces the loading state before the
 * calling screen first paints.
 */
export function useFunds(): UseFunds {
  const funds = useContext(FundsContext);
  if (funds === null) throw new Error('useFunds must be used under <FundsProvider>');
  const { start } = funds;
  useLayoutEffect(start, [start]);
  return funds;
}
