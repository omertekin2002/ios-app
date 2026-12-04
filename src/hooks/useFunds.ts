/**
 * fund-returns' `funds.json` for the Funds tab: the cached copy at once, then a background refresh,
 * and a refresh on demand (pull to refresh, retry).
 *
 * Only the Funds screen calls this, and tabs mount lazily, so the 1.7 MB file is not read or
 * downloaded until the tab first opens; the tab then stays mounted, keeping the loaded list.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { useMemo } from 'react';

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

export function useFunds(): { view: FundsView; refresh: () => Promise<void> } {
  const { state, refresh } = useFeed(fundsFeed);
  const view = useMemo(() => fundsViewOf(state), [state]);
  return { view, refresh };
}
