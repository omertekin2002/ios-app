/**
 * Pinned futures contracts: the board's Pinned section.
 *
 * Pure module: no React Native imports, so `node --test` can run it directly.
 * The rows are the board's own contracts, in the file's order; the detail screen's star uses
 * `pinButtonOf` from `pins.ts`, like the fund detail screen's.
 */

import type { ContractPin } from '../data/market/contract-pins.ts';
import type { Contract, Market } from '../data/market/schema.ts';

// The same texts as `pins.ts`'s, written here so the board never loads the funds modules it imports.

/** The Pinned section's header. */
export const PINNED_HEADER = 'Pinned';

/** What a pinned row says when the current file does not list its symbol. */
export const PIN_NOT_LISTED = 'No longer listed';

/** The header above the board's full contract list while the Pinned section shows. */
export const ALL_CONTRACTS_HEADER = 'All contracts';

/** The heading above the board's contract list while no Pinned section shows. */
export const CONTRACTS_HEADER = 'Contracts';

/** A pinned symbol of the selected market that the current file does not list. */
export type UnlistedContractRow = {
  market: string;
  symbol: string;
  /** {@link PIN_NOT_LISTED}. */
  status: string;
  /** e.g. "USDTRYZ2026, no longer listed.", what VoiceOver speaks. */
  accessibilityLabel: string;
};

export type PinnedContractRow =
  | { kind: 'contract'; contract: Contract }
  | { kind: 'unlisted'; row: UnlistedContractRow };

/** The one empty list every call without pins returns, so a memoized section sees no change. */
const EMPTY: readonly never[] = Object.freeze([]);

/**
 * The Pinned section's rows for the board's selected `market`: its pinned contracts the file lists,
 * in the file's order (as the board lists them), then each pinned symbol of this market the file does
 * not list, in pin order. Pins of other markets are left out. Empty when this market has no pins:
 * always the same frozen array, so don't change the result.
 */
export function pinnedContractRowsOf(market: Market, pins: readonly ContractPin[]): readonly PinnedContractRow[] {
  if (pins.length === 0) return EMPTY;
  const symbols = new Set(pins.filter((pin) => pin.market === market.key).map((pin) => pin.symbol));
  if (symbols.size === 0) return EMPTY;
  const rows: PinnedContractRow[] = market.contracts
    .filter((contract) => symbols.has(contract.symbol))
    .map((contract) => ({ kind: 'contract', contract }));
  const listed = new Set(market.contracts.map((contract) => contract.symbol));
  for (const symbol of symbols) {
    if (listed.has(symbol)) continue;
    rows.push({
      kind: 'unlisted',
      row: {
        market: market.key,
        symbol,
        status: PIN_NOT_LISTED,
        accessibilityLabel: `${symbol}, ${PIN_NOT_LISTED.toLowerCase()}.`,
      },
    });
  }
  return rows;
}
