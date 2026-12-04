/**
 * The Funds tab: search, the return horizon and list order, each row's text and VoiceOver label,
 * and what the screen shows while `funds.json` loads (the shared load reducer from `load-state.ts`).
 *
 * Pure module: no React Native imports, so `node --test` can run it directly.
 * Values are shown as published; nothing is recalculated.
 */

import { isOlderFunds } from '../data/funds/cache.ts';
import type { FundsLoadError } from '../data/funds/load.ts';
import type { Fund, FundReturns, FundsSnapshot } from '../data/funds/schema.ts';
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

/** A published return horizon: a key of `funds.json`'s `returns`. */
export type ReturnHorizon = keyof FundReturns;

/** The horizon the list sorts and shows by default. */
export const DEFAULT_HORIZON: ReturnHorizon = '1y';

type HorizonText = { key: ReturnHorizon; label: string; spoken: string };

/** Every published horizon, shortest first, with its short label and the name VoiceOver speaks. */
export const RETURN_HORIZONS: readonly HorizonText[] = [
  { key: '1m', label: '1 mo', spoken: '1-month' },
  { key: '3m', label: '3 mo', spoken: '3-month' },
  { key: '6m', label: '6 mo', spoken: '6-month' },
  { key: 'ytd', label: 'YTD', spoken: 'Year-to-date' },
  { key: '1y', label: '1 yr', spoken: '1-year' },
  { key: '3y', label: '3 yr', spoken: '3-year' },
  { key: '5y', label: '5 yr', spoken: '5-year' },
];

function horizonText(horizon: ReturnHorizon): HorizonText {
  return RETURN_HORIZONS.find((h) => h.key === horizon) as HorizonText;
}

/** One segment of the horizon picker. */
export type HorizonTab = {
  key: ReturnHorizon;
  /** e.g. "3 mo". */
  label: string;
  /** e.g. "3-month return", what VoiceOver speaks for the segment. */
  accessibilityLabel: string;
  selected: boolean;
};

/** One segment per horizon, shortest first, with exactly `selected` selected. */
export function horizonTabsOf(selected: ReturnHorizon): HorizonTab[] {
  return RETURN_HORIZONS.map((h) => ({
    key: h.key,
    label: h.label,
    accessibilityLabel: `${h.spoken} return`,
    selected: h.key === selected,
  }));
}

/** That horizon's return descending; funds without one last; ties by code. Returns a new array. */
export function sortFundsBy(funds: readonly Fund[], horizon: ReturnHorizon): Fund[] {
  return [...funds].sort((a, b) => {
    const ra = a.returns[horizon];
    const rb = b.returns[horizon];
    if (ra !== rb) {
      if (ra === null) return 1;
      if (rb === null) return -1;
      return rb - ra;
    }
    return a.code < b.code ? -1 : a.code > b.code ? 1 : 0;
  });
}

// Turkish letters folded to the Latin letter they are typed as on a keyboard without them.
const FOLD: Record<string, string> = {
  i: 'I',
  ı: 'I',
  İ: 'I',
  Ç: 'C',
  Ğ: 'G',
  Ö: 'O',
  Ş: 'S',
  Ü: 'U',
  Â: 'A',
  Î: 'I',
  Û: 'U',
};

/**
 * Text as search compares it: upper case with Turkish rules (`i` → `İ`, `ı` → `I`), then the
 * Turkish letters folded to plain Latin ones, so `istanbul`, `İSTANBUL` and `ISTANBUL` are equal and
 * `isik`, `ışık` and `IŞIK` are too. Folding both dotted and dotless I also matches names published
 * with the other one (fund-returns has `DEĞIŞKEN` next to `DEĞİŞKEN`).
 * Explicit, so it does not depend on the platform's locale data.
 */
export function foldForSearch(text: string): string {
  return text
    .replace(/[iıİ]/g, (c) => FOLD[c] as string)
    .toUpperCase()
    .replace(/[ÇĞÖŞÜÂÎÛ]/g, (c) => FOLD[c] as string);
}

/** The words of a query, folded; none for an empty or whitespace-only query. */
function queryWords(query: string): string[] {
  return foldForSearch(query).split(/\s+/).filter((word) => word !== '');
}

/**
 * Whether a fund matches a search query: every whitespace-separated word appears in its code or its
 * name, ignoring case (with Turkish rules) and Turkish letters. An empty query matches every fund.
 */
export function matchesFundQuery(fund: Fund, query: string): boolean {
  return matchesWords(fund, queryWords(query));
}

function matchesWords(fund: Fund, words: readonly string[]): boolean {
  if (words.length === 0) return true;
  const code = foldForSearch(fund.code);
  const name = foldForSearch(fund.name);
  return words.every((word) => code.includes(word) || name.includes(word));
}

/** The funds that match `query`, in their given order. Returns a new array. */
export function filterFunds(funds: readonly Fund[], query: string): Fund[] {
  const words = queryWords(query);
  return funds.filter((fund) => matchesWords(fund, words));
}

/** Whether a query filters anything at all (it has a non-space character). */
export function isActiveQuery(query: string): boolean {
  return query.trim() !== '';
}

/** e.g. "3 of 1,078 funds". */
export function fundCountText(shown: number, total: number): string {
  const format = (n: number) => new Intl.NumberFormat('en-US').format(n);
  return `${format(shown)} of ${format(total)} ${total === 1 ? 'fund' : 'funds'}`;
}

/** e.g. "No funds match “xyz”." */
export function noMatchText(query: string): string {
  return `No funds match \u201c${query.trim()}\u201d.`;
}

export type FundRow = {
  code: string;
  name: string;
  /** The umbrella type, or "—". */
  umbrella: string;
  /** "Risk 6", or "—". */
  risk: string;
  /** The chosen horizon's return, e.g. "104.41%", or "—". */
  returnText: string;
  /** The chosen horizon's published return, for its colour. */
  returnValue: number | null;
  /** The chosen horizon's short label, e.g. "1 yr". */
  horizonLabel: string;
  /** e.g. "DHV, DENİZ PORTFÖY … FONU. Risk 7. 1-year return 104.41%." */
  accessibilityLabel: string;
};

export function fundRowOf(fund: Fund, horizon: ReturnHorizon = DEFAULT_HORIZON): FundRow {
  const { label, spoken } = horizonText(horizon);
  const returnValue = fund.returns[horizon];
  const returnText = formatPercent(returnValue);
  const risk = fund.risk === null ? MISSING : `Risk ${fund.risk}`;
  const spokenRisk = fund.risk === null ? 'Risk not published' : risk;
  const spokenReturn = returnValue === null ? 'not published' : returnText;
  return {
    code: fund.code,
    name: fund.name,
    umbrella: fund.umbrella ?? MISSING,
    risk,
    returnText,
    returnValue,
    horizonLabel: label,
    accessibilityLabel: `${fund.code}, ${fund.name}. ${spokenRisk}. ${spoken} return ${spokenReturn}.`,
  };
}

/** The rows the list shows: funds sorted by `horizon`, then those matching `query`. */
export function fundRowsOf(
  snapshot: FundsSnapshot,
  horizon: ReturnHorizon = DEFAULT_HORIZON,
  query = '',
): FundRow[] {
  return filterFunds(sortFundsBy(snapshot.funds, horizon), query).map((fund) => fundRowOf(fund, horizon));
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
