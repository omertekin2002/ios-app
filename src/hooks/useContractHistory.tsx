/**
 * futuresyield's history archive for the contract detail screen, one file per market: the cached
 * copy at once, then a background refresh, and a refresh on demand (pull to refresh, "Try again")
 * that joins the one already running.
 *
 * `ContractHistoryProvider` holds every market's archive once, in the root layout, so all contracts
 * of a market share one download while the app runs; `useContractHistory(market)` reads one. The
 * provider starts idle: a market's archive is not read or downloaded until a contract of that market
 * opens, so using only the board never fetches it.
 *
 * The rules live in the pure modules (`data/market/history-load.ts`, `lib/contract-history.ts`);
 * this module only adds AsyncStorage and `fetch`.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, type ReactNode } from 'react';

import { loadCachedHistory, refreshHistory, type HistorySources } from '../data/market/history-load.ts';
import { historiesReducer, historyViewOf, type HistoryView } from '../lib/contract-history.ts';

const sources: HistorySources = {
  fetch: (url, init) => fetch(url, init),
  storage: AsyncStorage,
};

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

  const refresh = useCallback((market: string): Promise<void> => {
    const running = inFlight.current.get(market);
    if (running !== undefined) return running;
    dispatch({ market, action: { type: 'refresh-started' } });
    const run = refreshHistory(sources, market).then((outcome) => {
      dispatch({
        market,
        action: outcome.ok
          ? { type: 'refresh-succeeded', snapshot: outcome.snapshot }
          : { type: 'refresh-failed', error: outcome.error },
      });
      inFlight.current.delete(market);
    });
    inFlight.current.set(market, run);
    return run;
  }, []);

  // The cache before the network, once per market while the app runs.
  const start = useCallback(
    (market: string) => {
      if (market === '' || started.current.has(market)) return;
      started.current.add(market);
      void loadCachedHistory(sources, market).then((cached) => {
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
 * Refreshes a market's archive without starting it, for the detail screen's pull to refresh (its
 * "Yield history" section has already started it). Must be called under {@link ContractHistoryProvider}.
 */
export function useRefreshContractHistory(): (market: string) => Promise<void> {
  const context = useContext(ContractHistoryContext);
  if (context === null) throw new Error('useRefreshContractHistory must be used under <ContractHistoryProvider>');
  return context.refresh;
}
