/**
 * futuresyield's history archive for the contract detail and spot screens, one file per market: the cached
 * copy at once, then a background refresh, and a refresh on demand (pull to refresh, "Try again")
 * that joins the one already running.
 *
 * `ContractHistoryProvider` holds every market's archive once, in the root layout, so all contracts
 * of a market share one download while the app runs; `useContractHistory(market)` reads one. The
 * provider starts idle: a market's archive is not read or downloaded until a contract of that market,
 * or its spot screen, opens, so using only the board never fetches it. The spot screen and the
 * market's contract screens share the same archive and download.
 *
 * On iOS with the native engine (`modules/vade-native`), the cache uses the native store
 * (`data/sync-store`) and downloads run off the JavaScript thread via `VadeNative.fetchConditional`
 * (since release iOS bundles leave out `fetch`). Elsewhere (the web) the cache is `localStorage`
 * through `data/sync-store` and the refresh is `fetch` with `If-None-Match`.
 *
 * The rules live in the pure modules (`data/market/history-load.ts`, `lib/contract-history.ts`);
 * this module only wires them to the platform.
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, type ReactNode } from 'react';

import { FETCH_TIMEOUT_MS, HttpStatusError, NetworkError, TimeoutError } from '../data/http.ts';
import { InvalidHistoryDataError, latestHistoryDate, parseMarketHistory, type MarketHistory } from '../data/market/history.ts';
import {
  historyCacheKey,
  historyUrl,
  loadCachedHistory,
  parseCachedHistoryEntry,
  refreshHistoryWithEtag,
  saveHistoryIfNotOlder,
  toHistoryLoadError,
  type ConditionalHistoryRefreshOutcome,
} from '../data/market/history-load.ts';
import { getSyncString, isSyncStoreAvailable, syncAsyncStorageAdapter, vadeNative } from '../data/sync-store';
import { historiesReducer, historyViewOf, type HistoryView } from '../lib/contract-history.ts';

type MarketHistoryMeta = { etag: string | null; latestDate: string | null };

/** Downloads and parses one market's archive through the native engine (off the JS thread). */
async function refreshHistoryNative(
  market: string,
  meta: MarketHistoryMeta | undefined,
): Promise<ConditionalHistoryRefreshOutcome> {
  const native = vadeNative;
  if (native === null) return refreshHistoryWeb(market, meta);
  try {
    const result = await native.fetchConditional(historyUrl(market), meta?.etag ?? null, FETCH_TIMEOUT_MS);
    switch (result.kind) {
      case 'not-modified':
        return { ok: true, notModified: true, etag: result.etag };
      case 'http-error':
        return { ok: false, error: new HttpStatusError(result.status, 'The history archive') };
      case 'timeout':
        return { ok: false, error: new TimeoutError(FETCH_TIMEOUT_MS, 'The history archive') };
      case 'network-error':
        return { ok: false, error: new NetworkError(new Error(result.message), 'the history archive') };
      case 'ok': {
        let raw: unknown;
        try {
          raw = JSON.parse(result.body);
        } catch {
          return { ok: false, error: new InvalidHistoryDataError('$', 'the response is not valid JSON') };
        }
        const history = parseMarketHistory(raw, market);
        const now = new Date();
        const saved = await saveHistoryIfNotOlder(
          syncAsyncStorageAdapter,
          { raw, rawJson: result.body, history, etag: result.etag },
          now,
          { knownLatestDate: meta !== undefined ? meta.latestDate : undefined },
        );
        return {
          ok: true,
          notModified: false,
          snapshot: history,
          saved,
          savedAt: now.toISOString(),
          etag: result.etag,
        };
      }
    }
  } catch (error) {
    return { ok: false, error: toHistoryLoadError(error) };
  }
}

function refreshHistoryWeb(
  market: string,
  meta: MarketHistoryMeta | undefined,
): Promise<ConditionalHistoryRefreshOutcome> {
  return refreshHistoryWithEtag(
    { fetch: (url, init) => fetch(url, init), storage: syncAsyncStorageAdapter },
    market,
    {
      ifNoneMatch: meta?.etag ?? undefined,
      knownLatestDate: meta !== undefined ? meta.latestDate : undefined,
    },
  );
}

function loadCachedHistorySync(market: string) {
  const text = getSyncString(historyCacheKey(market));
  return text === null ? null : parseCachedHistoryEntry(text, market);
}

type ContractHistoryContextValue = {
  views: Readonly<Record<string, HistoryView>>;
  /** Reads the cache and starts the first refresh for `market`; does nothing once started. */
  start: (market: string) => void;
  /** Starts a refresh of `market`, or joins the one already running. Never rejects. */
  refresh: (market: string) => Promise<void>;
};

const ContractHistoryContext = createContext<ContractHistoryContextValue | null>(null);

/** Holds every market's archive once for the screens under it; mount it in the root layout. */
export function ContractHistoryProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(historiesReducer, {});
  const inFlight = useRef(new Map<string, Promise<void>>());
  const started = useRef(new Set<string>());
  const meta = useRef(new Map<string, MarketHistoryMeta>());

  const recordFreshMeta = useCallback((market: string, snapshot: MarketHistory, etag: string | null) => {
    const current = meta.current.get(market);
    const nextLatest = latestHistoryDate(snapshot);
    if (current?.latestDate != null && (nextLatest ?? '') < current.latestDate) return;
    meta.current.set(market, { etag, latestDate: nextLatest });
  }, []);

  const refresh = useCallback(
    (market: string): Promise<void> => {
      if (market === '') return Promise.resolve();
      const running = inFlight.current.get(market);
      if (running !== undefined) return running;
      dispatch({ market, action: { type: 'refresh-started' } });
      const currentMeta = meta.current.get(market);
      const run = (
        vadeNative !== null ? refreshHistoryNative(market, currentMeta) : refreshHistoryWeb(market, currentMeta)
      ).then((outcome) => {
        if (!outcome.ok) {
          dispatch({ market, action: { type: 'refresh-failed', error: outcome.error } });
        } else if (outcome.notModified) {
          if (currentMeta !== undefined && outcome.etag !== null) {
            meta.current.set(market, { ...currentMeta, etag: outcome.etag });
          }
          dispatch({ market, action: { type: 'refresh-not-modified' } });
        } else {
          recordFreshMeta(market, outcome.snapshot, outcome.etag);
          dispatch({ market, action: { type: 'refresh-succeeded', snapshot: outcome.snapshot } });
        }
        inFlight.current.delete(market);
      });
      inFlight.current.set(market, run);
      return run;
    },
    [recordFreshMeta],
  );

  // The cache before the network, once per market while the app runs.
  const start = useCallback(
    (market: string) => {
      if (market === '' || started.current.has(market)) return;
      started.current.add(market);
      if (isSyncStoreAvailable()) {
        const cached = loadCachedHistorySync(market);
        meta.current.set(market, {
          etag: cached?.etag ?? null,
          latestDate: cached === null ? null : latestHistoryDate(cached.snapshot),
        });
        dispatch({ market, action: { type: 'cache-read', cached } });
        void refresh(market);
        return;
      }
      void loadCachedHistory({ storage: syncAsyncStorageAdapter }, market).then((cached) => {
        if (!meta.current.has(market)) {
          meta.current.set(market, {
            etag: cached?.etag ?? null,
            latestDate: cached === null ? null : latestHistoryDate(cached.snapshot),
          });
        }
        dispatch({ market, action: { type: 'cache-read', cached } });
        void refresh(market);
      });
    },
    [refresh],
  );

  const views = useMemo(
    () => Object.fromEntries(Object.entries(state).map(([market, entry]) => [market, historyViewOf(entry)])),
    [state],
  );
  const value = useMemo(() => ({ views, start, refresh }), [views, start, refresh]);
  return <ContractHistoryContext.Provider value={value}>{children}</ContractHistoryContext.Provider>;
}

export type UseContractHistory = {
  view: HistoryView;
  /** Refreshes this market's archive (pull to refresh, "Try again"). Never rejects. */
  refresh: () => Promise<void>;
};

/**
 * One market's archive; the first call for a market starts loading it. Must be called under
 * {@link ContractHistoryProvider}.
 */
export function useContractHistory(market: string): UseContractHistory {
  const context = useContext(ContractHistoryContext);
  if (context === null) throw new Error('useContractHistory must be used under <ContractHistoryProvider>');
  const { views, start, refresh } = context;
  useEffect(() => start(market), [start, market]);
  const view = views[market] ?? historyViewOf(undefined);
  const refreshMarket = useCallback(() => refresh(market), [refresh, market]);
  return useMemo(() => ({ view, refresh: refreshMarket }), [view, refreshMarket]);
}

/**
 * Refreshes a market's archive without starting it, for a detail or spot screen's pull to refresh (its
 * "History" section has already started it). Must be called under {@link ContractHistoryProvider}.
 */
export function useRefreshContractHistory(): (market: string) => Promise<void> {
  const context = useContext(ContractHistoryContext);
  if (context === null) throw new Error('useRefreshContractHistory must be used under <ContractHistoryProvider>');
  return context.refresh;
}
