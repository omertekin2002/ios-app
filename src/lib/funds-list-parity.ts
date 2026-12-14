/**
 * The TypeScript half of the Funds list parity check (`scripts/check-native-parity.ts`): what the
 * Funds tab shows for a filter, built from the app's own list functions, in the shape the Swift
 * harness (`modules/vade-native/parity/FundsList.swift`) prints for `VadeFundsListModel.content`
 * and `VadeFundsArchive.rowText`; and the text rules `VadeFundsText` ports, run on their own.
 *
 * A list case's shape: `head` (the items above the rows: headers, the count line, the Pinned
 * section's funds as `<code>@<position>` and its codes the file doesn't list), `rows` (the shown
 * rows as `<code>@<position>`), `emptyText`, `showsClearFilters`, `total`, and `rowText` (every
 * shown and pinned row's {@link FundRow}, keyed by `<code>@<position>`). It is what `FundsList.tsx`
 * renders: {@link fundRowsOf}, {@link pinnedRowsOf}, {@link fundsListHeadOf}, {@link fundCountText},
 * {@link noMatchText} and {@link hasActiveFilters}.
 *
 * The cases are `src/data/funds/fixtures/list/cases.json`. The TypeScript code is the reference.
 *
 * Pure module: no React Native imports, so `node --test` can run it directly.
 */

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { canonicalize, firstDifference, type Difference } from '../data/market/parity.ts';
import { parseFundsSnapshot, type Fund, type FundsSnapshot } from '../data/funds/schema.ts';
import { formatPercent } from './format.ts';
import {
  DEFAULT_HORIZON,
  FUNDS_HEADER,
  foldForSearch,
  fundCountText,
  fundRowsOf,
  fundsListHeadOf,
  hasActiveFilters,
  isFiltering,
  noMatchText,
  RETURN_HORIZONS,
  sortFundsBy,
  type FundFilters,
  type FundRow,
  type ReturnHorizon,
} from './funds.ts';
// The Pinned header as PinnedSection.tsx renders it (from contract-pins.ts, not pins.ts' copy).
import { PINNED_HEADER } from './contract-pins.ts';
import { ALL_FUNDS_HEADER, pinnedRowsOf } from './pins.ts';
import { DEFAULT_SEPARATORS, numberSeparators, setNumberSeparators, type NumberSeparators } from './separators.ts';

/**
 * The section headers' test ids, as `FundsList.tsx` (`funds-header`) and `PinnedSection.tsx`
 * (`pinned-header`) set them and `PinnedFunds.tsx` passes (`all-funds-header`). The components are
 * TSX, which Node can't load; `funds-list-parity.test.ts` checks these ids appear in them.
 */
export const HEADER_TEST_IDS = {
  funds: 'funds-header',
  pinned: 'pinned-header',
  allFunds: 'all-funds-header',
} as const;

/** One list case, as `cases.json` writes it. Only `name`, `about` and `funds` are required. */
export type ListCase = {
  name: string;
  about: string;
  /** The funds file, relative to the cases file. */
  funds: string;
  /** Default `''`. */
  query?: string;
  /** A key of `returns`; default {@link DEFAULT_HORIZON}. */
  horizon?: string;
  /** Default `null`: every type. */
  umbrella?: string | null;
  /** Default none. */
  risks?: number[];
  /** Pinned codes in pin order; default none. */
  pinned?: string[];
  /** Default `.` and `,` (en-US). */
  separators?: NumberSeparators;
};

export type NoMatchCase = { query: string; filters: boolean };

/** The text rules' inputs, each run with every separator set. */
export type TextTable = {
  separators: NumberSeparators[];
  /** `foldForSearch` inputs. */
  fold: string[];
  /** `formatPercent` inputs, written as numbers are in JavaScript (`"-0"`, `"1e21"`). */
  percent: string[];
  /** `fundCountText(shown, total)` inputs, as `[shown, total]`. */
  count: [number, number][];
  /** `String(Number(input))` inputs: what a row writes a risk class with. */
  number: string[];
  /** `noMatchText` inputs; `filters` stands for any active filter. */
  noMatch: NoMatchCase[];
};

export type ListCasesFile = { about?: string; cases: ListCase[]; text: TextTable };

export function readListCases(path: string): ListCasesFile {
  return JSON.parse(readFileSync(path, 'utf8')) as ListCasesFile;
}

/** A case's funds file, as a path. */
export function fundsFileOf(casesPath: string, listCase: ListCase): string {
  return resolve(dirname(casesPath), listCase.funds);
}

/** A file's bytes read as the app's JavaScript reader reads them (as `typeScriptFundsOutcome` does). */
function snapshotOf(bytes: Uint8Array): FundsSnapshot {
  return parseFundsSnapshot(JSON.parse(new TextDecoder('utf-8').decode(bytes)));
}

function horizonOf(listCase: ListCase): ReturnHorizon {
  const key = listCase.horizon ?? DEFAULT_HORIZON;
  const found = RETURN_HORIZONS.find((horizon) => horizon.key === key);
  if (found === undefined) throw new Error(`Case ${listCase.name}: unknown horizon ${key}`);
  return found.key;
}

/** Runs `build` with `separators` as the app's number separators, then puts the previous ones back. */
function withSeparators<T>(separators: NumberSeparators, build: () => T): T {
  const previous = numberSeparators();
  setNumberSeparators(separators);
  try {
    return build();
  } finally {
    setNumberSeparators(previous);
  }
}

/** Every field of the row `FundRow.tsx` renders: a field added to {@link FundRow} fails the check until Swift prints it. */
function rowTextOf(row: FundRow): Record<string, unknown> {
  return { ...row };
}

/**
 * What the Funds tab shows for a case, in the Swift harness's shape. Rows are written as
 * `<code>@<position>` (the fund's position in the snapshot, as the archive numbers it), found from
 * the row objects {@link fundRowsOf} shares between the full list and every filtered one.
 */
export function listParityView(bytes: Uint8Array, listCase: ListCase): unknown {
  const snapshot = snapshotOf(bytes);
  const horizon = horizonOf(listCase);
  const query = listCase.query ?? '';
  const filters: FundFilters = { umbrella: listCase.umbrella ?? null, risks: listCase.risks ?? [] };
  const pinned = listCase.pinned ?? [];
  const separators = listCase.separators ?? DEFAULT_SEPARATORS;

  return withSeparators(separators, () => {
    // The full list's rows are in `sortFundsBy`'s order (the funds parity check compares that order
    // with the archive's); every other list shares its row objects.
    const positions = new Map<Fund, number>();
    snapshot.funds.forEach((fund, at) => positions.set(fund, at));
    const sorted = sortFundsBy(snapshot.funds, horizon);
    const all = fundRowsOf(snapshot, horizon);
    const entries = new Map<FundRow, string>();
    all.forEach((row, i) => {
      const fund = sorted[i] as Fund;
      if (row.code !== fund.code) throw new Error(`Case ${listCase.name}: the list's row ${i} is ${row.code}, sortFundsBy has ${fund.code}`);
      entries.set(row, `${fund.code}@${positions.get(fund)}`);
    });
    const entryOf = (row: FundRow): string => {
      const entry = entries.get(row);
      if (entry === undefined) throw new Error(`Case ${listCase.name}: row ${row.code} is not one of the list's rows`);
      return entry;
    };
    const rowText: Record<string, unknown> = {};

    const rows = fundRowsOf(snapshot, horizon, query, filters);
    const pinnedRows = pinnedRowsOf(snapshot, pinned, horizon);
    const filtering = isFiltering(query, filters);
    const total = snapshot.funds.length;

    const head: unknown[] = [];
    switch (fundsListHeadOf(filtering, rows.length, pinnedRows.length)) {
      case 'count':
        head.push({ kind: 'count', text: fundCountText(rows.length, total, separators) });
        break;
      case 'pinned':
        head.push({ kind: 'header', title: PINNED_HEADER, testID: HEADER_TEST_IDS.pinned, spaced: false });
        for (const pin of pinnedRows) {
          if (pin.kind === 'fund') {
            const entry = entryOf(pin.row);
            head.push({ kind: 'pinned', fund: entry });
            rowText[entry] = rowTextOf(pin.row);
          } else {
            head.push({
              kind: 'unlisted',
              code: pin.row.code,
              status: pin.row.status,
              accessibilityLabel: pin.row.accessibilityLabel,
            });
          }
        }
        head.push({ kind: 'header', title: ALL_FUNDS_HEADER, testID: HEADER_TEST_IDS.allFunds, spaced: true });
        break;
      case 'heading':
        head.push({ kind: 'header', title: FUNDS_HEADER, testID: HEADER_TEST_IDS.funds, spaced: false });
        break;
      case 'none':
        break;
    }

    const shown = rows.map((row) => {
      const entry = entryOf(row);
      rowText[entry] = rowTextOf(row);
      return entry;
    });
    // FundsList.tsx renders the no-match text (and "Clear filters" with a filter on) only while
    // filtering leaves no row.
    const empty = filtering && rows.length === 0;
    return {
      head,
      rows: shown,
      emptyText: empty ? noMatchText(query, filters) : null,
      showsClearFilters: empty && hasActiveFilters(filters),
      total,
      rowText,
    };
  });
}

/** Any active filter, for `noMatchText`'s cases (only whether one is active matters). */
const SOME_FILTER: FundFilters = { umbrella: 'any', risks: [] };

/** The text rules on their own, with one separator set, in the Swift harness's shape. */
export function textParityView(table: TextTable, separators: NumberSeparators): unknown {
  const fold: Record<string, string> = {};
  for (const input of table.fold) fold[input] = foldForSearch(input);
  const percent: Record<string, string> = {};
  for (const input of table.percent) percent[input] = formatPercent(Number(input), 2, separators);
  const count: Record<string, string> = {};
  for (const [shown, total] of table.count) count[`${shown} of ${total}`] = fundCountText(shown, total, separators);
  const number: Record<string, string> = {};
  for (const input of table.number) number[input] = String(Number(input));
  const noMatch = table.noMatch.map(({ query, filters }) => ({
    query,
    filters,
    text: noMatchText(query, filters ? SOME_FILTER : { umbrella: null, risks: [] }),
  }));
  return { separators: { decimal: separators.decimal, grouping: separators.grouping }, fold, percent, count, number, noMatch };
}

/** How one list case or text line compares. */
export type ListParityResult =
  | { kind: 'same' }
  | { kind: 'mismatch'; difference: Difference; where: string }
  /** The harness printed `ERROR <reason>` (or something that isn't JSON). */
  | { kind: 'error'; message: string };

/** `noMatch[2].text` with the query that line is for, e.g. `noMatch[2] (query " a ", filters).text`. */
function annotate(path: string, typescript: unknown): string {
  const match = /^noMatch\[(\d+)\]/.exec(path);
  if (match === null) return path;
  const entry = (typescript as { noMatch?: NoMatchCase[] }).noMatch?.[Number(match[1])];
  if (entry === undefined) return path;
  return `${match[0]} (query ${JSON.stringify(entry.query)}, ${entry.filters ? 'filters' : 'no filters'})${path.slice(match[0].length)}`;
}

/** Compares the TypeScript view of a case (or text line) with the Swift harness's line for it. */
export function compareListLine(typescript: unknown, swiftLine: string): ListParityResult {
  if (swiftLine.startsWith('ERROR')) return { kind: 'error', message: swiftLine };
  let swift: unknown;
  try {
    swift = JSON.parse(swiftLine);
  } catch {
    return { kind: 'error', message: `The Swift harness printed neither JSON nor ERROR: ${swiftLine}` };
  }
  const difference = firstDifference(canonicalize(typescript), canonicalize(swift));
  return difference === null ? { kind: 'same' } : { kind: 'mismatch', difference, where: annotate(difference.path, typescript) };
}

/** A separator set as a label, e.g. `decimal "," grouping "."`. */
export function separatorsLabel(separators: NumberSeparators): string {
  return `decimal ${JSON.stringify(separators.decimal)} grouping ${JSON.stringify(separators.grouping)}`;
}
