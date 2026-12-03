/**
 * Live market data for every screen: the cached snapshot at once, then a background refresh, a
 * refresh on demand (pull to refresh, retry) and one each time the app comes back to the foreground.
 *
 * `MarketProvider` holds that state once, in the root layout, so the board and the contract detail
 * screen share one snapshot, one refresh at a time and one clock; `useMarket()` reads it.
 *
 * The rules live in the pure modules (`data/market/load.ts`, `lib/market-state.ts`); this module
 * only wires them to AsyncStorage, `fetch`, AppState and a clock.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AppState } from 'react-native';

import { loadCachedMarket, refreshMarket, type MarketSources } from '../data/market/load.ts';
import { initialMarketState, marketReducer, marketViewOf, type MarketView } from '../lib/market-state.ts';

const sources: MarketSources = {
  fetch: (url, init) => fetch(url, init),
  storage: AsyncStorage,
};

/** How often the shown age ("12 min ago") is recomputed. */
const CLOCK_TICK_MS = 30_000;

export type UseMarket = {
  view: MarketView;
  /** Starts a refresh, or joins the one already running; resolves when it ends. Never rejects. */
  refresh: () => Promise<void>;
  /** The time the freshness banner is computed for, in ms since the epoch. */
  now: number;
};

function useMarketSource(): UseMarket {
  const [state, dispatch] = useReducer(marketReducer, initialMarketState);
  const [now, setNow] = useState(() => Date.now());
  const inFlight = useRef<Promise<void> | null>(null);

  const refresh = useCallback((): Promise<void> => {
    if (inFlight.current !== null) return inFlight.current;
    dispatch({ type: 'refresh-started' });
    const run = refreshMarket(sources).then((outcome) => {
      dispatch(
        outcome.ok
          ? { type: 'refresh-succeeded', snapshot: outcome.snapshot }
          : { type: 'refresh-failed', error: outcome.error },
      );
      setNow(Date.now());
      inFlight.current = null;
    });
    inFlight.current = run;
    return run;
  }, []);

  // Launch: the cache before the network.
  useEffect(() => {
    let mounted = true;
    void loadCachedMarket(sources).then((cached) => {
      if (!mounted) return;
      dispatch({ type: 'cache-read', cached });
      void refresh();
    });
    return () => {
      mounted = false;
    };
  }, [refresh]);

  // Back from the background: refresh.
  useEffect(() => {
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
  }, [refresh]);

  // Keep the shown age honest while the screen stays open.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), CLOCK_TICK_MS);
    return () => clearInterval(timer);
  }, []);

  const view = useMemo(() => marketViewOf(state), [state]);
  return useMemo(() => ({ view, refresh, now }), [view, refresh, now]);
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
