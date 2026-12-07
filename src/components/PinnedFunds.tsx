import { memo, useCallback } from 'react';

import { ALL_FUNDS_HEADER, type PinnedRow } from '../lib/pins.ts';
import { FundRow } from './FundRow.tsx';
import { PinnedSection, UnlistedPinRow } from './PinnedSection.tsx';

type Props = { rows: readonly PinnedRow[]; onPress: (code: string) => void };

/**
 * The Funds tab's Pinned section, shown above the full list: the pinned funds as the list shows
 * them, then any pinned code the current file no longer lists, and a header for the full list
 * below. Each row opens the fund's detail screen.
 */
export const PinnedFunds = memo(function PinnedFunds({ rows, onPress }: Props) {
  return (
    <PinnedSection allHeader={ALL_FUNDS_HEADER} allHeaderTestID="all-funds-header">
      {rows.map((pin) =>
        pin.kind === 'fund' ? (
          <FundRow key={pin.row.code} row={pin.row} onPress={onPress} testID="pinned-row" />
        ) : (
          <UnlistedFund
            key={pin.row.code}
            code={pin.row.code}
            status={pin.row.status}
            accessibilityLabel={pin.row.accessibilityLabel}
            onPress={onPress}
          />
        ),
      )}
    </PinnedSection>
  );
});

type UnlistedProps = {
  code: string;
  status: string;
  accessibilityLabel: string;
  onPress: (code: string) => void;
};

/** A pinned code the current file does not list; it opens the fund's "no longer listed" screen. */
const UnlistedFund = memo(function UnlistedFund({ code, status, accessibilityLabel, onPress }: UnlistedProps) {
  const press = useCallback(() => onPress(code), [onPress, code]);
  return (
    <UnlistedPinRow
      name={code}
      status={status}
      accessibilityLabel={accessibilityLabel}
      accessibilityHint="Shows fund details"
      nameTestID="fund-code"
      onPress={press}
    />
  );
});
