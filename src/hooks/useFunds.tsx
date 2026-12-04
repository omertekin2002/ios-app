/**
 * fund-returns' `funds.json` for every funds screen: the cached copy at once, then a background
 * refresh, a refresh on demand (pull to refresh, retry) and one each time the app comes back to the
 * foreground, plus the clock the freshness banner is computed for.
 *
 * `FundsProvider` holds that state once, in the root layout, so the Funds tab and the fund detail
 * screen share one snapshot and one refresh at a time; `useFunds()` reads it. The provider starts
 * idle: the 1.7 MB file is not read or downloaded until a screen first calls `useFunds()` (the Funds
 * tab, or a fund link), so using only the board never fetches it. Once loaded it stays loaded, and
 * only then does a return to the foreground refresh it (an app left open overnight picks up the
 * morning file).
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';

import { loadCachedFunds, refreshFunds, type FundsLoadError, type FundsSources } from '../data/funds/load.ts';
import type { FundsSnapshot } from '../data/funds/schema.ts';
import { fundsReducer, fundsViewOf, initialFundsState, type FundsView } from '../lib/funds.ts';
import { useFeed, type FeedSource } from './useFeed.ts';

const sources: FundsSources = {
  fetch: (url, init) => fetch(url, init),
  storage: AsyncStorage,
};

const fundsFeed: FeedSource<FundsSnapshot, FundsLoadError> = {
  reducer: fundsReducer,
  initialState: initialFundsState,
  loadCached: () => loadCachedFunds(sources),
  refresh: () => refreshFunds(sources),
};

/** How often the shown age ("3 h ago") is recomputed. */
const CLOCK_TICK_MS = 30_000;

export type UseFunds = {
  view: FundsView;
  /** Starts a refresh, or joins the one already running; resolves when it ends. Never rejects. */
  refresh: () => Promise<void>;
  /** The time the freshness banner is computed for, in ms since the epoch. */
  now: number;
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
  const [now, setNow] = useState(() => Date.now());

  // Recompute the shown age whenever the data or the load state changes (e.g. a refresh ends).
  useEffect(() => setNow(Date.now()), [state]);

  // Back from the background: refresh, once the feed has started (never the first download).
  useEffect(() => {
    if (!started) return;
    let wasInBackground = false;
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'background') {
        wasInBackground = true;
      } else if (next === 'active' && wasInBackground) {
        wasInBackground = false;
        setNow(Date.now());
        void refresh();
      }
    });
    return () => subscription.remove();
  }, [started, refresh]);

  // Keep the shown age honest while a funds screen stays open.
  useEffect(() => {
    if (!started) return;
    const timer = setInterval(() => setNow(Date.now()), CLOCK_TICK_MS);
    return () => clearInterval(timer);
  }, [started]);

  const view = useMemo(() => fundsViewOf(state), [state]);
  const value = useMemo(() => ({ view, refresh, now, start }), [view, refresh, now, start]);
  return <FundsContext.Provider value={value}>{children}</FundsContext.Provider>;
}

/**
 * The shared fund data; the first call starts loading it. Must be called under {@link FundsProvider}.
 */
export function useFunds(): UseFunds {
  const funds = useContext(FundsContext);
  if (funds === null) throw new Error('useFunds must be used under <FundsProvider>');
  const { start } = funds;
  useEffect(start, [start]);
  return funds;
}
