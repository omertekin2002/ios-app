import type { Market } from '../data/market/schema.ts';
import { ALL_CONTRACTS_HEADER, type PinnedContractRow } from '../lib/contract-pins.ts';
import { ContractRow } from './ContractRow.tsx';
import { PinnedSection, UnlistedPinRow } from './PinnedSection.tsx';

type Props = {
  /** The board's selected market; its `priceDigits` format the rows as the full list does. */
  market: Market;
  rows: readonly PinnedContractRow[];
  /** Opens the contract's detail screen (or its "no longer listed" screen). */
  onPress: (market: string, symbol: string) => void;
};

/**
 * The board's Pinned section, shown above the contract list: the selected market's pinned contracts
 * as the list shows them, then any pinned symbol the current file no longer lists, and a header for
 * the full list below.
 */
export function PinnedContracts({ market, rows, onPress }: Props) {
  return (
    <PinnedSection allHeader={ALL_CONTRACTS_HEADER} allHeaderTestID="all-contracts-header">
      {rows.map((pin) =>
        pin.kind === 'contract' ? (
          <ContractRow
            key={pin.contract.symbol}
            contract={pin.contract}
            priceDigits={market.priceDigits}
            onPress={() => onPress(market.key, pin.contract.symbol)}
            testID="pinned-row"
          />
        ) : (
          <UnlistedPinRow
            key={pin.row.symbol}
            name={pin.row.symbol}
            status={pin.row.status}
            accessibilityLabel={pin.row.accessibilityLabel}
            accessibilityHint="Shows contract details"
            nameTestID="contract-label"
            onPress={() => onPress(pin.row.market, pin.row.symbol)}
          />
        ),
      )}
    </PinnedSection>
  );
}
