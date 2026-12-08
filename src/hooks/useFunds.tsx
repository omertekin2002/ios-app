/**
 * fund-returns' `funds.json` for every funds screen: the cached copy before the screen first paints,
 * then a background refresh, a refresh on demand (pull to refresh, retry) and one each time the app
 * comes back to the foreground.
 *
 * `FundsProvider` holds that state once, in the root layout, so the Funds tab and the fund detail
 * screen share one snapshot and one refresh at a time; `useFunds()` reads it. The provider is only a
 * shell until a screen first calls `useFunds()` (the Funds tab, or a fund link): until then it
 * mounts no feed, reads no cache and evaluates none of the funds modules, so using only the board
 * never touches them. That call mounts the feed in a layout effect, so the saved list (where the
 * store is synchronous) is on the screen's first frame. Once loaded it stays loaded, and only then
 * does a return to the foreground refresh it (an app left open overnight picks up the morning file).
 * The shown age comes from the shared clock in `useNow.ts`, read only by the freshness banners.
 *
 * On iOS with the native engine (`modules/vade-native`) the funds live in the engine: the screens
 * get a summary of the saved index (its time, its count and its fund types, a few hundred bytes),
 * the list is drawn natively from the engine's index (`FundsList.native.tsx`) and a fund's detail is
 * read from it when its screen opens. The refresh downloads and indexes the file off the JavaScript
 * thread, and an HTTP 304 costs no download, parse or write; JavaScript parses nothing. Elsewhere
 * (the web) the cache is `localStorage` through `data/sync-store.ts`, the refresh is `fetch` with
 * `If-None-Match`, and the screens get the whole parsed snapshot.
 *
 * The view is rebuilt only when what it shows changes: a refresh starting or ending (or an HTTP 304)
 * while a list is on screen leaves it, and every screen reading it, as it was.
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

// Every import below is evaluated only once the feed mounts (inline requires): nothing at module
// scope touches them.
import { FUNDS_CACHE_KEY, parseCachedFundsEntry } from '../data/funds/cache.ts';
import { FUNDS_URL } from '../data/funds/fetch.ts';
import { loadCachedFunds, refreshFundsWithEtag, toFundsLoadError, type FundsLoadError } from '../data/funds/load.ts';
import { InvalidFundsDataError, parseFundsSnapshot, type FundsSnapshot } from '../data/funds/schema.ts';
import { FETCH_TIMEOUT_MS, HttpStatusError, NetworkError, TimeoutError } from '../data/http.ts';
import { getSyncString, isSyncStoreAvailable, syncAsyncStorageAdapter, vadeNative } from '../data/sync-store';
import { fundsReducer, fundsViewOf, initialFundsState, type FundsView as SnapshotFundsView } from '../lib/funds.ts';
import {
  createLoadReducer,
  initialLoadState,
  isOfflineError,
  OFFLINE_NOTICE,
  REFRESH_FAILED_NOTICE,
  type LoadState,
} from '../lib/load-state.ts';
import type { VadeNativeModule } from '../../modules/vade-native/src/VadeNative.types.ts';
import { useFeed, type CachedFeedEntry, type FeedRefreshContext, type FeedRefreshOutcome, type FeedSource } from './useFeed.ts';
import { bumpNow } from './useNow.ts';

/**
 * The native engine's summary of its saved funds index: `fetchedAt`, how many funds it lists,
 * its fund types by count, and a `revision` that changes whenever the index does.
 */
export type FundsSummary = NonNullable<ReturnType<VadeNativeModule['getFundsSummarySync']>>;

/** The engine's download-and-index result. */
type NativeFundsIndexResult = Awaited<ReturnType<VadeNativeModule['fetchAndIndexFunds']>>;

/**
 * What the funds screens show: loading, an error, the parsed snapshot (`list`, the web) or the
 * native engine's summary (`native-list`, iOS: the rows come from the engine).
 */
export type FundsView =
  | SnapshotFundsView
  | { kind: 'native-list'; summary: FundsSummary; notice: string | null };

export type UseFunds = {
  view: FundsView;
  /** Starts a refresh, or joins the one already running; resolves when it ends. Never rejects. */
  refresh: () => Promise<void>;
};

// MARK: - Provider

/** Before the feed mounts: loading, and nothing to refresh. */
const IDLE: UseFunds = { view: { kind: 'loading' }, refresh: () => Promise.resolve() };

const FundsContext = createContext<UseFunds>(IDLE);
/** Mounts the feed; does nothing once mounted. `null` outside a {@link FundsProvider}. */
const FundsStartContext = createContext<(() => void) | null>(null);

/**
 * Holds the funds feed once for every screen under it; mount it in the root layout. Until a screen
 * calls {@link useFunds} it is only this shell: the feed mounts beside the screens (never around
 * them, so mounting it remounts nothing) and hands its state up.
 */
export function FundsProvider({ children }: { children: ReactNode }) {
  const [started, setStarted] = useState(false);
  const [funds, setFunds] = useState<UseFunds>(IDLE);
  const start = useCallback(() => setStarted(true), []);
  return (
    <FundsStartContext.Provider value={start}>
      <FundsContext.Provider value={funds}>{children}</FundsContext.Provider>
      {started ? <FundsFeed publish={setFunds} /> : null}
    </FundsStartContext.Provider>
  );
}

/**
 * The shared fund data; the first call starts loading it. Must be called under {@link FundsProvider}.
 * It starts the feed in a layout effect, so the saved list replaces the loading state before the
 * calling screen first paints.
 */
export function useFunds(): UseFunds {
  const start = useContext(FundsStartContext);
  if (start === null) throw new Error('useFunds must be used under <FundsProvider>');
  useLayoutEffect(start, [start]);
  return useContext(FundsContext);
}

// MARK: - Feed

type Publish = (funds: UseFunds) => void;

/** The feed for this platform: the engine's summary where it is there, else the parsed snapshot. */
function FundsFeed({ publish }: { publish: Publish }) {
  const native = vadeNative;
  return native !== null ? <SummaryFundsFeed native={native} publish={publish} /> : <SnapshotFundsFeed publish={publish} />;
}

/** Hands the feed's state up to {@link FundsProvider} before paint, whenever it changes. */
function usePublish(publish: Publish, view: FundsView, refresh: () => Promise<void>): void {
  const funds = useMemo(() => ({ view, refresh }), [view, refresh]);
  useLayoutEffect(() => publish(funds), [publish, funds]);
}

/** Back from the background: show the age for now, and refresh. */
function useForegroundRefresh(refresh: () => Promise<void>): void {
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
}

/** The notice under the freshness banner when the last refresh failed, as `fundsViewOf` words it. */
function noticeOf(error: FundsLoadError | null): string | null {
  if (error === null) return null;
  return isOfflineError(error) ? OFFLINE_NOTICE : REFRESH_FAILED_NOTICE;
}

/** iOS: the engine's summary, its rows drawn natively. */
function SummaryFundsFeed({ native, publish }: { native: VadeNativeModule; publish: Publish }) {
  const { state, refresh } = useFeed(summaryFeedOf(native));
  useForegroundRefresh(refresh);
  // `refreshing` matters only while nothing is shown (the loading screen).
  const { snapshot, cacheRead, error } = state;
  const loadingRefresh = snapshot === null && state.refreshing;
  const view = useMemo<FundsView>(
    () =>
      snapshot !== null
        ? { kind: 'native-list', summary: snapshot, notice: noticeOf(error) }
        : // Loading or the error screen, worded as the web's.
          fundsViewOf({ snapshot: null, cacheRead, error, refreshing: loadingRefresh }),
    [snapshot, cacheRead, loadingRefresh, error],
  );
  usePublish(publish, view, refresh);
  return null;
}

/** The web (or a build without the engine): the parsed snapshot. */
function SnapshotFundsFeed({ publish }: { publish: Publish }) {
  const { state, refresh } = useFeed(snapshotFeedOf());
  useForegroundRefresh(refresh);
  // `refreshing` matters only while nothing is shown (the loading screen).
  const { snapshot, cacheRead, error } = state;
  const loadingRefresh = snapshot === null && state.refreshing;
  const view = useMemo<FundsView>(
    () => fundsViewOf({ snapshot, cacheRead, error, refreshing: loadingRefresh }),
    [snapshot, cacheRead, loadingRefresh, error],
  );
  usePublish(publish, view, refresh);
  return null;
}

// MARK: - The engine's summary (iOS)

type SummaryRefreshOutcome = FeedRefreshOutcome<FundsSummary, FundsLoadError>;

/** Whether the entry an earlier version saved with AsyncStorage has been removed, once the engine saved an index. */
let legacyCacheRemoved = false;

function removeLegacyFundsCache(native: VadeNativeModule): void {
  if (legacyCacheRemoved) return;
  legacyCacheRemoved = true;
  try {
    // The 1.7 MB entry an earlier version saved is never read once the engine has an index.
    native.removeSync(FUNDS_CACHE_KEY);
  } catch {
    // It stays saved, unread.
  }
}

/** The engine's saved summary, or `null` when it has no index (or can't be read). Never throws. */
function readSummary(native: VadeNativeModule): FundsSummary | null {
  try {
    return native.getFundsSummarySync() ?? null;
  } catch {
    return null;
  }
}

function summaryEntryOf(summary: FundsSummary | null): CachedFeedEntry<FundsSummary> | null {
  return summary === null
    ? null
    : { snapshot: summary, savedAt: summary.savedAt ?? new Date().toISOString(), etag: summary.etag };
}

/** As `isOlderFunds`: published strictly before. */
function isOlderSummary(candidate: FundsSummary, current: FundsSummary): boolean {
  return Date.parse(candidate.fetchedAt) < Date.parse(current.fetchedAt);
}

/** The body the engine couldn't index, read as the web reads it, so the error names what's wrong. */
function unindexedError(rawBody: string): FundsLoadError {
  try {
    let raw: unknown;
    try {
      raw = JSON.parse(rawBody);
    } catch {
      throw new InvalidFundsDataError('$', 'the response is not valid JSON');
    }
    parseFundsSnapshot(raw);
  } catch (error) {
    return toFundsLoadError(error);
  }
  // The reader takes what the engine couldn't index: there is nothing to draw it with.
  return new InvalidFundsDataError('$', 'the response could not be indexed');
}

/** The engine's download-and-index result as a refresh outcome. */
function summaryOutcomeOf(native: VadeNativeModule, result: NativeFundsIndexResult): SummaryRefreshOutcome {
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
    case 'ok': {
      if (!result.indexed) return { ok: false, error: unindexedError(result.rawBody) };
      if (result.saved) {
        removeLegacyFundsCache(native);
        return { ok: true, snapshot: result.summary, etag: result.summary.etag };
      }
      // A newer copy is saved, so this one didn't replace it: show the one the engine holds (the
      // rows come from it).
      const held = readSummary(native) ?? result.summary;
      return { ok: true, snapshot: held, etag: held.etag };
    }
  }
}

/** Built on first use and then the same object, as `useFeed` needs. */
let summaryFeed: FeedSource<FundsSummary, FundsLoadError> | null = null;

function summaryFeedOf(native: VadeNativeModule): FeedSource<FundsSummary, FundsLoadError> {
  if (summaryFeed === null) {
    summaryFeed = {
      reducer: createLoadReducer<FundsSummary, FundsLoadError>(isOlderSummary),
      initialState: initialLoadState as LoadState<FundsSummary, FundsLoadError>,
      loadCachedSync: () => summaryEntryOf(readSummary(native)),
      loadCached: () => Promise.resolve(summaryEntryOf(readSummary(native))),
      refresh: async (context: FeedRefreshContext<FundsSummary>) => {
        try {
          const result = await native.fetchAndIndexFunds(
            FUNDS_URL,
            context.etag,
            context.snapshot?.fetchedAt ?? null,
            FETCH_TIMEOUT_MS,
          );
          return summaryOutcomeOf(native, result);
        } catch (error) {
          return { ok: false, error: toFundsLoadError(error) };
        }
      },
    };
  }
  return summaryFeed;
}

// MARK: - The parsed snapshot (web)

/** Built on first use and then the same object, as `useFeed` needs. */
let snapshotFeed: FeedSource<FundsSnapshot, FundsLoadError> | null = null;

function snapshotFeedOf(): FeedSource<FundsSnapshot, FundsLoadError> {
  if (snapshotFeed === null) {
    snapshotFeed = {
      reducer: fundsReducer,
      initialState: initialFundsState,
      // The web's `localStorage` (through the synchronous store).
      loadCachedSync: () => {
        const text = getSyncString(FUNDS_CACHE_KEY);
        return text === null ? null : parseCachedFundsEntry(text);
      },
      loadCached: () => loadCachedFunds({ storage: syncAsyncStorageAdapter }),
      refresh: (context) =>
        refreshFundsWithEtag(
          { fetch: (url, init) => fetch(url, init), storage: syncAsyncStorageAdapter },
          {
            ifNoneMatch: context.etag ?? undefined,
            // With a synchronous store and nothing shown, the cache was read and held nothing usable;
            // without one, leave it out so saving reads the cache to compare.
            knownFetchedAt: context.snapshot?.fetchedAt ?? (isSyncStoreAvailable() ? null : undefined),
          },
        ),
    };
  }
  return snapshotFeed;
}
