import { ALL_FUNDS_HEADER, type PinnedRow } from '../lib/pins.ts';
import { FundRow } from './FundRow.tsx';
import { PinnedSection, UnlistedPinRow } from './PinnedSection.tsx';

type Props = { rows: readonly PinnedRow[]; onPress: (code: string) => void };

/**
 * The Funds tab's Pinned section, shown above the full list: the pinned funds as the list shows
 * them, then any pinned code the current file no longer lists, and a header for the full list
 * below. Each row opens the fund's detail screen.
 */
export function PinnedFunds({ rows, onPress }: Props) {
  return (
    <PinnedSection allHeader={ALL_FUNDS_HEADER} allHeaderTestID="all-funds-header">
      {rows.map((pin) =>
        pin.kind === 'fund' ? (
          <FundRow key={pin.row.code} row={pin.row} onPress={onPress} testID="pinned-row" />
        ) : (
          <UnlistedPinRow
            key={pin.row.code}
            name={pin.row.code}
            status={pin.row.status}
            accessibilityLabel={pin.row.accessibilityLabel}
            accessibilityHint="Shows fund details"
            nameTestID="fund-code"
            onPress={() => onPress(pin.row.code)}
          />
        ),
      )}
    </PinnedSection>
  );
}
