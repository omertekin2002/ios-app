/**
 * What the board shows while live data loads: the shared load reducer (`load-state.ts`) for
 * `market.json`, and the screen and freshness banner derived from it.
 *
 * With nothing to show, a failed refresh is an error screen. The bundled fixture is never shown.
 *
 * Pure module: no React Native imports, so `node --test` can run it directly.
 */

import { isOlderSnapshot } from '../data/market/cache.ts';
import type { MarketLoadError } from '../data/market/load.ts';
import { UnsupportedSchemaError, type MarketSnapshot } from '../data/market/schema.ts';
import { freshnessOf, type FreshnessTone } from './freshness.ts';
import {
  createLoadReducer,
  initialLoadState,
  isOfflineError as isOffline,
  OFFLINE_NOTICE,
  REFRESH_FAILED_NOTICE,
  type LoadAction,
  type LoadState,
} from './load-state.ts';

export { OFFLINE_NOTICE, REFRESH_FAILED_NOTICE };

export type MarketState = LoadState<MarketSnapshot, MarketLoadError>;

export const initialMarketState: MarketState = initialLoadState;

export type MarketAction = LoadAction<MarketSnapshot, MarketLoadError>;

export const marketReducer = createLoadReducer<MarketSnapshot, MarketLoadError>(isOlderSnapshot);

export const UPDATE_APP_MESSAGE = "This version of Vade can't read the current data. Update the app.";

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
