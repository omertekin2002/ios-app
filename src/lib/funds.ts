/**
 * The Funds tab: list order, each row's text and VoiceOver label, and what the screen shows while
 * `funds.json` loads (the shared load reducer from `load-state.ts`).
 *
 * Pure module: no React Native imports, so `node --test` can run it directly.
 * Values are shown as published; nothing is recalculated.
 */

import { isOlderFunds } from '../data/funds/cache.ts';
import type { FundsLoadError } from '../data/funds/load.ts';
import type { Fund, FundsSnapshot } from '../data/funds/schema.ts';
import { formatPercent, MISSING } from './format.ts';
import {
  createLoadReducer,
  initialLoadState,
  isOfflineError,
  OFFLINE_NOTICE,
  REFRESH_FAILED_NOTICE,
  type LoadAction,
  type LoadState,
} from './load-state.ts';

/** 1-year return descending; funds without one last; ties by code. Returns a new array. */
export function sortFundsByOneYear(funds: readonly Fund[]): Fund[] {
  return [...funds].sort((a, b) => {
    const ra = a.returns['1y'];
    const rb = b.returns['1y'];
    if (ra !== rb) {
      if (ra === null) return 1;
      if (rb === null) return -1;
      return rb - ra;
    }
    return a.code < b.code ? -1 : a.code > b.code ? 1 : 0;
  });
}

export type FundRow = {
  code: string;
  name: string;
  /** The umbrella type, or "—". */
  umbrella: string;
  /** "Risk 6", or "—". */
  risk: string;
  /** e.g. "104.41%", or "—". */
  oneYear: string;
  /** The published 1-year return, for its colour. */
  oneYearValue: number | null;
  /** e.g. "DHV, DENİZ PORTFÖY … FONU. Risk 7. 1-year return 104.41%." */
  accessibilityLabel: string;
};

export function fundRowOf(fund: Fund): FundRow {
  const oneYearValue = fund.returns['1y'];
  const oneYear = formatPercent(oneYearValue);
  const risk = fund.risk === null ? MISSING : `Risk ${fund.risk}`;
  const spokenRisk = fund.risk === null ? 'Risk not published' : risk;
  const spokenReturn = oneYearValue === null ? 'not published' : oneYear;
  return {
    code: fund.code,
    name: fund.name,
    umbrella: fund.umbrella ?? MISSING,
    risk,
    oneYear,
    oneYearValue,
    accessibilityLabel: `${fund.code}, ${fund.name}. ${spokenRisk}. 1-year return ${spokenReturn}.`,
  };
}

/** Every fund's row, in list order. */
export function fundRowsOf(snapshot: FundsSnapshot): FundRow[] {
  return sortFundsByOneYear(snapshot.funds).map(fundRowOf);
}

export type FundsState = LoadState<FundsSnapshot, FundsLoadError>;
export type FundsAction = LoadAction<FundsSnapshot, FundsLoadError>;

export const initialFundsState: FundsState = initialLoadState;

export const fundsReducer = createLoadReducer<FundsSnapshot, FundsLoadError>(isOlderFunds);

export type FundsView =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'list'; snapshot: FundsSnapshot; notice: string | null };

export function fundsViewOf(state: FundsState): FundsView {
  if (state.snapshot !== null) {
    const error = state.error;
    return {
      kind: 'list',
      snapshot: state.snapshot,
      notice: error === null ? null : isOfflineError(error) ? OFFLINE_NOTICE : REFRESH_FAILED_NOTICE,
    };
  }
  if (!state.cacheRead || state.refreshing || state.error === null) return { kind: 'loading' };
  return {
    kind: 'error',
    message: isOfflineError(state.error)
      ? "Can't reach the fund data. Check your connection and try again."
      : "The fund data couldn't be loaded. Try again in a moment.",
  };
}
