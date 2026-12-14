/**
 * The contract detail screen: which contract a link points to, and the rows it shows.
 *
 * Pure module: no React Native imports, so `node --test` can run it directly.
 * Values are shown as published; these helpers only format them, never recalculate.
 */

import type { Contract, Market, MarketSnapshot } from '../data/market/schema.ts';
import {
  formatDays,
  formatPercent,
  formatPrice,
  formatPublishedNumber,
  formatSignedPercent,
  formatTimestamp,
  MISSING,
} from './format.ts';

/** Shown when a detail link names a contract the current file does not list. */
export const NO_LONGER_LISTED = 'This contract is no longer listed.';

/** Shown when a spot screen's link names a market the current file does not list. */
export const MARKET_NO_LONGER_LISTED = 'This market is no longer listed.';

export type ContractMatch = { market: Market; contract: Contract };

/**
 * The market and contract a detail link names, or `null` when the current file no longer lists
 * them (a refresh dropped an expired contract, a market futuresyield removed, or a stale link).
 */
export function findContract(
  snapshot: MarketSnapshot,
  marketKey: string,
  symbol: string,
): ContractMatch | null {
  if (!Object.prototype.hasOwnProperty.call(snapshot.markets, marketKey)) return null;
  const market = snapshot.markets[marketKey] as Market;
  const contract = market.contracts.find((candidate) => candidate.symbol === symbol);
  return contract === undefined ? null : { market, contract };
}

/** The detail screen's title, e.g. "Dec 2026 · USD/TRY". */
export function contractDetailTitle(contract: Contract, market: Market): string {
  return `${contract.label} · ${market.pair}`;
}

export type DetailRow = {
  /** Stable id for React keys and test ids, e.g. `bid`. */
  key: string;
  label: string;
  /** What the screen shows; {@link MISSING} when the file has no value. */
  value: string;
  /** "Bid: 52.1190", or "Bid: not available" for a missing value. */
  accessibilityLabel: string;
};

/** Daily yields are a small fraction of a percent, so they keep one more digit than the others. */
const DAILY_YIELD_DIGITS = 3;

const row = detailRow;

/** A detail row; a {@link MISSING} value is spoken as "not available". Shared with the fund detail screen. */
export function detailRow(key: string, label: string, value: string): DetailRow {
  const spoken = value === MISSING ? 'not available' : value;
  return { key, label, value, accessibilityLabel: `${label}: ${spoken}` };
}

function text(value: string | null): string {
  return value === null || value === '' ? MISSING : value;
}

/** A group of rows under a visible heading that VoiceOver's rotor can jump to. */
export type DetailGroup = {
  /** Stable id for React keys and test ids, e.g. `prices`. */
  key: string;
  /** e.g. "Prices". */
  heading: string;
  rows: DetailRow[];
};

/**
 * The detail screen's rows in their groups, in order: "Prices" (last price to annualized premium),
 * "Session" (open, high, low, volume and the update time they belong to, which can be an earlier
 * session than the file's), "Yield and maturity" (the three yields, maturity date, days to maturity
 * and status) and "Data" (price source). Prices use the market's `priceDigits`; the volume keeps
 * every published digit, so `0` reads as "0".
 */
export function contractDetailGroups(contract: Contract, market: Market): DetailGroup[] {
  const digits = market.priceDigits;
  return [
    {
      key: 'prices',
      heading: 'Prices',
      rows: [
        row('last', 'Last price', formatPrice(contract.last, digits)),
        row('change', 'Change', formatSignedPercent(contract.changePercent)),
        row('bid', 'Bid', formatPrice(contract.bid, digits)),
        row('ask', 'Ask', formatPrice(contract.ask, digits)),
        row('premium', 'Premium', formatPercent(contract.premiumPercent)),
        row('annualized-premium', 'Annualized premium', formatPercent(contract.annualizedPremiumPercent)),
      ],
    },
    {
      key: 'session',
      heading: 'Session',
      rows: [
        row('open', 'Open', formatPrice(contract.open, digits)),
        row('high', 'High', formatPrice(contract.high, digits)),
        row('low', 'Low', formatPrice(contract.low, digits)),
        row('volume', 'Volume', formatPublishedNumber(contract.volume)),
        row('updated-at', 'Updated at', formatTimestamp(contract.updatedAt)),
      ],
    },
    {
      key: 'yield-maturity',
      heading: 'Yield and maturity',
      rows: [
        row('daily-yield', 'Daily yield', formatPercent(contract.dailyYieldPercent, DAILY_YIELD_DIGITS)),
        row('monthly-yield', 'Monthly yield', formatPercent(contract.monthlyYieldPercent)),
        row('annual-yield', 'Annual yield', formatPercent(contract.annualizedYieldPercent)),
        row('maturity-date', 'Maturity date', text(contract.maturityDate)),
        row('days-to-maturity', 'Days to maturity', formatDays(contract.daysToMaturity)),
        row('status', 'Status', text(contract.status)),
      ],
    },
    {
      key: 'data',
      heading: 'Data',
      rows: [row('source', 'Source', text(contract.source))],
    },
  ];
}

/** Every row the detail screen shows, in order: {@link contractDetailGroups}' rows, without their headings. */
export function contractDetailRows(contract: Contract, market: Market): DetailRow[] {
  return contractDetailGroups(contract, market).flatMap((group) => group.rows);
}
