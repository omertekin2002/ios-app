/**
 * The fund detail screen: which fund a link points to, its header and the rows it shows.
 *
 * Pure module: no React Native imports, so `node --test` can run it directly.
 * Values are shown as published; these helpers only format them, never recalculate.
 */

import type { Fund, FundsSnapshot } from '../data/funds/schema.ts';
import { detailRow, type DetailGroup, type DetailRow } from './contract-detail.ts';
import { formatPercent, MISSING } from './format.ts';
import { fundByCode, RETURN_HORIZONS } from './funds.ts';
import { localizeNumber, numberSeparators, type NumberSeparators } from './separators.ts';

/** Shown when a detail link names a fund the current file does not list. */
export const FUND_NO_LONGER_LISTED = 'This fund is no longer listed.';

/**
 * The fund a detail link names, or `null` when the current file no longer lists it (a refresh
 * dropped it, or a stale link). Codes are matched exactly, as published; the first fund with the
 * code wins. A lookup in the snapshot's index (built once per snapshot), not a walk of every fund.
 */
export function findFund(snapshot: FundsSnapshot, code: string): Fund | null {
  return fundByCode(snapshot, code);
}

/** The detail screen's title: the fund code, e.g. "AAL". */
export function fundDetailTitle(fund: Fund): string {
  return fund.code;
}

export type FundDetailHeader = {
  /** The full name, as published. */
  name: string;
  /** The umbrella type, or "—". */
  umbrella: string;
  /** "Risk 6", or "—". */
  risk: string;
  /** e.g. "ATA PORTFÖY … FONU. Para Piyasası Şemsiye Fonu. Risk 1.", what VoiceOver speaks. */
  accessibilityLabel: string;
};

/** The header under the title: the full name, umbrella and risk class. */
export function fundDetailHeader(fund: Fund): FundDetailHeader {
  const umbrella = fund.umbrella ?? MISSING;
  const risk = fund.risk === null ? MISSING : `Risk ${fund.risk}`;
  const spokenUmbrella = fund.umbrella ?? 'Fund type not published';
  const spokenRisk = fund.risk === null ? 'Risk not published' : risk;
  return {
    name: fund.name,
    umbrella,
    risk,
    accessibilityLabel: `${fund.name}. ${spokenUmbrella}. ${spokenRisk}.`,
  };
}

/**
 * A published number with every digit it was published with, grouped by thousands, e.g.
 * `1097694261.28` → "1,097,694,261.28" and `3.807574` → "3.807574". Never rounds: the digits come
 * from the number's shortest round-trip form. A number JavaScript writes with an exponent (below
 * 1e-6 or from 1e21) is returned in that form. {@link MISSING} for null or a non-finite number.
 * Written with `separators`, e.g. "1.097.694.261,28" and "3,807574" with `,` as decimal separator.
 */
export function formatPublishedNumber(
  value: number | null | undefined,
  separators: NumberSeparators = numberSeparators(),
): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return MISSING;
  const text = String(value);
  if (text.includes('e')) return localizeNumber(text, separators);
  const negative = text.startsWith('-');
  const [whole = '', fraction] = (negative ? text.slice(1) : text).split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return localizeNumber(`${negative ? '-' : ''}${grouped}${fraction === undefined ? '' : `.${fraction}`}`, separators);
}

/** The fund size in TRY, e.g. "1,097,694,261.28 TRY", or "—". */
export function formatFundSize(size: number | null, separators: NumberSeparators = numberSeparators()): string {
  const value = formatPublishedNumber(size, separators);
  return value === MISSING ? MISSING : `${value} TRY`;
}

/** The latest price with its date, e.g. "3.807574 on 2026-12-03", or "—". */
export function formatLatestPrice(fund: Fund, separators: NumberSeparators = numberSeparators()): string {
  const latest = fund.latestPrice;
  if (latest === null) return MISSING;
  const price = formatPublishedNumber(latest.price, separators);
  return price === MISSING ? MISSING : `${price} on ${latest.date}`;
}

/**
 * The detail screen's rows in their groups, in order: "Returns", one row per return horizon in the
 * picker's order (1 mo to 5 yr), then "Details", the fund size and the latest price.
 */
export function fundDetailGroups(fund: Fund): DetailGroup[] {
  const returns = RETURN_HORIZONS.map((horizon) => {
    const row = detailRow(`return-${horizon.key}`, `${horizon.label} return`, formatPercent(fund.returns[horizon.key]));
    const spoken = row.value === MISSING ? 'not available' : row.value;
    return { ...row, accessibilityLabel: `${horizon.spoken} return: ${spoken}` };
  });
  return [
    { key: 'returns', heading: 'Returns', rows: returns },
    {
      key: 'details',
      heading: 'Details',
      rows: [
        detailRow('size', 'Fund size', formatFundSize(fund.size)),
        detailRow('latest-price', 'Latest price', formatLatestPrice(fund)),
      ],
    },
  ];
}

/** Every row the detail screen shows, in order: {@link fundDetailGroups}' rows, without their headings. */
export function fundDetailRows(fund: Fund): DetailRow[] {
  return fundDetailGroups(fund).flatMap((group) => group.rows);
}
