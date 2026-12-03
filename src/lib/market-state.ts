/**
 * What the board shows while live data loads: a reducer over cache and refresh results, and the
 * screen and freshness banner derived from it.
 *
 * Rules: the cache shows at once; a fetched snapshot replaces it unless it is older; a failed
 * refresh keeps whatever is shown and reports the error; with nothing to show, a failure is an
 * error screen. The bundled fixture is never shown.
 *
 * Pure module: no React Native imports, so `node --test` can run it directly.
 */

import { isOlderSnapshot, type CachedMarket } from '../data/market/cache.ts';
import { NetworkError, TimeoutError } from '../data/market/fetch.ts';
import type { MarketLoadError } from '../data/market/load.ts';
import { UnsupportedSchemaError, type MarketSnapshot } from '../data/market/schema.ts';
import { freshnessOf, type FreshnessTone } from './freshness.ts';

export type MarketState = {
  snapshot: MarketSnapshot | null;
  /** The cache has been read (whether or not it held anything). */
  cacheRead: boolean;
  refreshing: boolean;
  /** The last refresh's error; cleared by a successful refresh. */
  error: MarketLoadError | null;
};

export const initialMarketState: MarketState = {
  snapshot: null,
  cacheRead: false,
  refreshing: false,
  error: null,
};

export type MarketAction =
  | { type: 'cache-read'; cached: CachedMarket | null }
  | { type: 'refresh-started' }
  | { type: 'refresh-succeeded'; snapshot: MarketSnapshot }
  | { type: 'refresh-failed'; error: MarketLoadError };

/** The newer of the two; `current` wins ties so the shown data does not flicker. */
function newer(current: MarketSnapshot | null, candidate: MarketSnapshot): MarketSnapshot {
  if (current === null) return candidate;
  return isOlderSnapshot(candidate, current) ? current : candidate;
}

export function marketReducer(state: MarketState, action: MarketAction): MarketState {
  switch (action.type) {
    case 'cache-read':
      return {
        ...state,
        cacheRead: true,
        snapshot: action.cached === null ? state.snapshot : newer(state.snapshot, action.cached.snapshot),
      };
    case 'refresh-started':
      return { ...state, refreshing: true };
    case 'refresh-succeeded':
      return { ...state, refreshing: false, error: null, snapshot: newer(state.snapshot, action.snapshot) };
    case 'refresh-failed':
      return { ...state, refreshing: false, error: action.error };
  }
}

export const UPDATE_APP_MESSAGE = "This version of Vade can't read the current data. Update the app.";
export const OFFLINE_NOTICE = 'Offline, showing saved data.';
export const REFRESH_FAILED_NOTICE = "Couldn't refresh, showing saved data.";

function isOffline(error: MarketLoadError): boolean {
  return error instanceof NetworkError || error instanceof TimeoutError;
}

/** The line under the freshness banner when the last refresh failed. */
function noticeFor(error: MarketLoadError): string {
  if (error instanceof UnsupportedSchemaError) return UPDATE_APP_MESSAGE;
  return isOffline(error) ? OFFLINE_NOTICE : REFRESH_FAILED_NOTICE;
}

function errorScreenMessage(error: MarketLoadError): string {
  if (error instanceof UnsupportedSchemaError) return UPDATE_APP_MESSAGE;
  if (isOffline(error)) return "Can't reach the market data. Check your connection and try again.";
  return "The market data couldn't be loaded. Try again in a moment.";
}

export type MarketView =
  | { kind: 'loading' }
  | { kind: 'error'; message: string; unsupported: boolean }
  | { kind: 'board'; snapshot: MarketSnapshot; notice: string | null; offline: boolean };

export function marketViewOf(state: MarketState): MarketView {
  if (state.snapshot !== null) {
    return {
      kind: 'board',
      snapshot: state.snapshot,
      notice: state.error === null ? null : noticeFor(state.error),
      offline: state.error !== null && isOffline(state.error),
    };
  }
  if (!state.cacheRead || state.refreshing || state.error === null) return { kind: 'loading' };
  return {
    kind: 'error',
    message: errorScreenMessage(state.error),
    unsupported: state.error instanceof UnsupportedSchemaError,
  };
}

const TONE_LABELS: Record<FreshnessTone, string> = {
  fresh: 'Up to date',
  stale: 'Delayed',
  closed: 'Market closed',
};

const TONE_SENTENCES: Record<FreshnessTone, string> = {
  fresh: 'Market data is up to date.',
  stale: 'Market data is delayed.',
  closed: 'The market is closed.',
};

export type FreshnessBanner = {
  tone: FreshnessTone;
  /** "Up to date", "Delayed" or "Market closed". */
  label: string;
  /** "Updated 12 min ago". */
  age: string;
  notice: string | null;
  /** Everything above as one sentence for VoiceOver. */
  accessibilityLabel: string;
};

export function freshnessBannerOf(
  snapshot: MarketSnapshot,
  notice: string | null,
  now: Date | number,
): FreshnessBanner {
  const { tone, ageText } = freshnessOf(snapshot.generatedAt, snapshot.refreshIntervalMinutes, now);
  const label = TONE_LABELS[tone];
  const age = ageText === 'age unknown' ? 'Update time unknown' : `Updated ${ageText}`;
  const sentence = `${TONE_SENTENCES[tone]} ${age}.`;
  return {
    tone,
    label,
    age,
    notice,
    accessibilityLabel: notice === null ? sentence : `${sentence} ${notice}`,
  };
}
