/**
 * Pinned funds: the Funds tab's Pinned section, and the pin button both detail screens share.
 *
 * Pure module: no React Native imports, so `node --test` can run it directly.
 * Values are shown as published; the rows are the main list's own row objects (`fundRowsOf`), in its
 * order, read from the snapshot's cached index rather than sorted again per call.
 */

import type { FundsSnapshot } from '../data/funds/schema.ts';
import { fundByCode, pinnedFundRowsOf, type FundRow, type ReturnHorizon } from './funds.ts';

/** The Pinned section's header. */
export const PINNED_HEADER = 'Pinned';

/** The header above the full list while the Pinned section shows. */
export const ALL_FUNDS_HEADER = 'All funds';

/** What a pinned row says when the current file does not list its code. */
export const PIN_NOT_LISTED = 'No longer listed';

/** A pinned code the current file does not list (a refresh dropped it). */
export type UnlistedPinRow = {
  code: string;
  /** {@link PIN_NOT_LISTED}. */
  status: string;
  /** e.g. "AAL, no longer listed.", what VoiceOver speaks. */
  accessibilityLabel: string;
};

export type PinnedRow = { kind: 'fund'; row: FundRow } | { kind: 'unlisted'; row: UnlistedPinRow };

/** The one empty list every call without pins returns, so a memoized section sees no change. */
const EMPTY: readonly never[] = Object.freeze([]);

/**
 * The Pinned section's rows: the pinned funds the file lists, as the main list shows them for
 * `horizon` and in its order (highest return first, funds without one last, ties by code), then
 * each pinned code it does not list, in pin order. Empty when nothing is pinned: always the same
 * frozen array, so don't change the result.
 */
export function pinnedRowsOf(
  snapshot: FundsSnapshot,
  pinnedCodes: readonly string[],
  horizon: ReturnHorizon,
): readonly PinnedRow[] {
  if (pinnedCodes.length === 0) return EMPTY;
  const rows: PinnedRow[] = pinnedFundRowsOf(snapshot, pinnedCodes, horizon).map((row) => ({ kind: 'fund', row }));
  for (const code of new Set(pinnedCodes)) {
    if (fundByCode(snapshot, code) === null) {
      rows.push({
        kind: 'unlisted',
        row: { code, status: PIN_NOT_LISTED, accessibilityLabel: `${code}, ${PIN_NOT_LISTED.toLowerCase()}.` },
      });
    }
  }
  return rows;
}

/** A detail screen's pin button, for a fund (`AAL`) or a contract (`USDTRYZ2026`). */
export type PinButton = {
  /** "★" when pinned, "☆" when not. */
  icon: string;
  /** "Unpin AAL" when pinned, "Pin AAL" when not; what VoiceOver speaks. */
  accessibilityLabel: string;
  /** Whether it is pinned: the button's selected state. */
  selected: boolean;
};

export function pinButtonOf(name: string, pinned: boolean): PinButton {
  return {
    icon: pinned ? '★' : '☆',
    accessibilityLabel: `${pinned ? 'Unpin' : 'Pin'} ${name}`,
    selected: pinned,
  };
}
