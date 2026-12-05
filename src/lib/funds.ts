/**
 * The Funds tab: search, the fund type and risk filters, the return horizon and list order, each row's text and VoiceOver label,
 * and what the screen shows while `funds.json` loads (the shared load reducer from `load-state.ts`).
 *
 * Pure module: no React Native imports, so `node --test` can run it directly.
 * Values are shown as published; nothing is recalculated.
 */

import { isOlderFunds } from '../data/funds/cache.ts';
import type { FundsLoadError } from '../data/funds/load.ts';
import type { Fund, FundReturns, FundsSnapshot } from '../data/funds/schema.ts';
import { formatPercent, MISSING } from './format.ts';
import { localizeNumber, numberSeparators, type NumberSeparators } from './separators.ts';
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

/** A count with grouping, e.g. 1078 → "1,078" (or "1.078" with `.` as grouping separator). */
function formatCount(count: number, separators: NumberSeparators = numberSeparators()): string {
  return localizeNumber(new Intl.NumberFormat('en-US').format(count), separators);
}

/** e.g. "3 of 1,078 funds" (or "3 of 1.078 funds" with `.` as grouping separator). */
export function fundCountText(
  shown: number,
  total: number,
  separators: NumberSeparators = numberSeparators(),
): string {
  const format = (n: number) => formatCount(n, separators);
  return `${format(shown)} of ${format(total)} ${total === 1 ? 'fund' : 'funds'}`;
}

/**
 * The empty-result text: e.g. "No funds match “xyz”.", or with a filter active "No funds match these
 * filters." and "No funds match “xyz” with these filters."
 */
export function noMatchText(query: string, filters: FundFilters = NO_FILTERS): string {
  if (!hasActiveFilters(filters)) return `No funds match \u201c${query.trim()}\u201d.`;
  if (!isActiveQuery(query)) return 'No funds match these filters.';
  return `No funds match \u201c${query.trim()}\u201d with these filters.`;
}

/**
 * What VoiceOver announces once the list settles after the query, a filter or the horizon changes:
 * the count line ("12 of 1,078 funds") or the no-match text while something narrows the list, and
 * the whole list's size ("1,078 funds") once nothing does.
 */
export function resultsAnnouncementOf(
  shown: number,
  total: number,
  query: string,
  filters: FundFilters,
  separators: NumberSeparators = numberSeparators(),
): string {
  if (!isFiltering(query, filters)) return fundsText(total, separators);
  return shown > 0 ? fundCountText(shown, total, separators) : noMatchText(query, filters);
}

/** The list's heading while no Pinned section shows (with one, its "All funds" heading is used). */
export const FUNDS_HEADER = 'Funds';

/**
 * What sits above the fund rows: the "N of 1,078 funds" count while a search or filter narrows the
 * list (nothing when nothing matches: the no-match text replaces the list), the Pinned section when
 * there are pins, or else the "Funds" heading.
 */
export type FundsListHead = 'count' | 'pinned' | 'heading' | 'none';

export function fundsListHeadOf(filtering: boolean, shown: number, pinned: number): FundsListHead {
  if (filtering) return shown > 0 ? 'count' : 'none';
  return pinned > 0 ? 'pinned' : 'heading';
}

/**
 * The fund type and risk filters. `umbrella` is one published umbrella name, or `null` for every
 * type. `risks` are the selected risk classes; none selected means every fund, including those with
 * no published risk.
 */
export type FundFilters = { umbrella: string | null; risks: readonly number[] };

/** No filter: every fund. */
export const NO_FILTERS: FundFilters = { umbrella: null, risks: [] };

/** The TEFAS risk classes, lowest first. */
export const RISK_CLASSES: readonly number[] = [1, 2, 3, 4, 5, 6, 7];

/** Whether either filter narrows the list. */
export function hasActiveFilters(filters: FundFilters): boolean {
  return filters.umbrella !== null || filters.risks.length > 0;
}

/** Whether the query or either filter narrows the list. */
export function isFiltering(query: string, filters: FundFilters): boolean {
  return isActiveQuery(query) || hasActiveFilters(filters);
}

/**
 * Whether a fund passes the filters: its umbrella is the chosen one (a fund with no umbrella passes
 * only "All types"), and its risk is one of the selected classes (a fund with no published risk
 * passes only when no class is selected).
 */
export function matchesFundFilters(fund: Fund, filters: FundFilters): boolean {
  if (filters.umbrella !== null && fund.umbrella !== filters.umbrella) return false;
  if (filters.risks.length > 0 && (fund.risk === null || !filters.risks.includes(fund.risk))) return false;
  return true;
}

/** The filters with `umbrella` chosen (`null` for every type). */
export function withUmbrella(filters: FundFilters, umbrella: string | null): FundFilters {
  return { ...filters, umbrella };
}

/** The filters with `risk` selected if it was not, or deselected if it was; classes stay lowest first. */
export function toggleRisk(filters: FundFilters, risk: number): FundFilters {
  const risks = filters.risks.includes(risk)
    ? filters.risks.filter((r) => r !== risk)
    : [...filters.risks, risk].sort((a, b) => a - b);
  return { ...filters, risks };
}

const UMBRELLA_SUFFIX = ' Şemsiye Fonu';

/** The fund type chips' group, which each chip's VoiceOver label starts with. */
export const FUND_TYPE_GROUP = 'Fund type';

/** The risk chips' group, which each chip's VoiceOver label starts with. */
export const RISK_CLASS_GROUP = 'Risk class';

function fundsText(count: number, separators: NumberSeparators = numberSeparators()): string {
  return `${formatCount(count, separators)} ${count === 1 ? 'fund' : 'funds'}`;
}

/** One fund type chip. */
export type UmbrellaOption = {
  /** The umbrella as published, e.g. "Para Piyasası Şemsiye Fonu"; what the filter matches. */
  umbrella: string;
  /** The umbrella without a trailing " Şemsiye Fonu", e.g. "Para Piyasası". */
  label: string;
  /**
   * e.g. "Fund type: Para Piyasası Şemsiye Fonu, 52 funds", what VoiceOver speaks for the chip: its
   * group first, since iOS doesn't speak a label on the row that holds the chips.
   */
  accessibilityLabel: string;
  /** How many funds in the snapshot have this umbrella. */
  count: number;
};

/**
 * One option per umbrella in the snapshot, most funds first, ties by label (ignoring case and
 * Turkish letters, as search does). Read from the data, so a new umbrella needs no app update.
 */
export function umbrellaOptionsOf(snapshot: FundsSnapshot): UmbrellaOption[] {
  const counts = new Map<string, number>();
  for (const fund of snapshot.funds) {
    if (fund.umbrella !== null) counts.set(fund.umbrella, (counts.get(fund.umbrella) ?? 0) + 1);
  }
  const options = [...counts].map(([umbrella, count]) => ({
    umbrella,
    label:
      umbrella.endsWith(UMBRELLA_SUFFIX) && umbrella.length > UMBRELLA_SUFFIX.length
        ? umbrella.slice(0, -UMBRELLA_SUFFIX.length)
        : umbrella,
    accessibilityLabel: `${FUND_TYPE_GROUP}: ${umbrella}, ${fundsText(count)}`,
    count,
  }));
  const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return options.sort(
    (a, b) =>
      b.count - a.count ||
      compare(foldForSearch(a.label), foldForSearch(b.label)) ||
      compare(a.umbrella, b.umbrella),
  );
}

/** The "All types" chip's VoiceOver label, e.g. "Fund type: All types, 1,078 funds". */
export function allTypesLabelOf(snapshot: FundsSnapshot): string {
  return `${FUND_TYPE_GROUP}: All types, ${fundsText(snapshot.funds.length)}`;
}

/** One risk class chip. */
export type RiskOption = {
  risk: number;
  /** e.g. "3". */
  label: string;
  /** e.g. "Risk class 3", what VoiceOver speaks for the chip (the visible label is just "3"). */
  accessibilityLabel: string;
  selected: boolean;
};

/** One chip per risk class 1–7, each selected when `filters` selects it. */
export function riskOptionsOf(filters: FundFilters): RiskOption[] {
  return RISK_CLASSES.map((risk) => ({
    risk,
    label: String(risk),
    accessibilityLabel: `${RISK_CLASS_GROUP} ${risk}`,
    selected: filters.risks.includes(risk),
  }));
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

/** The rows the list shows: funds sorted by `horizon`, then those matching `query` and `filters`. */
export function fundRowsOf(
  snapshot: FundsSnapshot,
  horizon: ReturnHorizon = DEFAULT_HORIZON,
  query = '',
  filters: FundFilters = NO_FILTERS,
): FundRow[] {
  const filtered = hasActiveFilters(filters)
    ? snapshot.funds.filter((fund) => matchesFundFilters(fund, filters))
    : snapshot.funds;
  return filterFunds(sortFundsBy(filtered, horizon), query).map((fund) => fundRowOf(fund, horizon));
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
