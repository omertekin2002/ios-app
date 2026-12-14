import { memo, useCallback } from 'react';

import type { Contract, Market } from '../data/market/schema.ts';
import { ALL_CONTRACTS_HEADER, type PinnedContractRow } from '../lib/contract-pins.ts';
import type { LastUpdateCue } from '../lib/last-update.ts';
import { ContractRow } from './ContractRow.tsx';
import { PinnedSection, UnlistedPinRow } from './PinnedSection.tsx';

type Props = {
  /** The board's selected market; its `priceDigits` format the rows as the full list does. */
  market: Market;
  rows: readonly PinnedContractRow[];
  /** Each contract's earlier published yield to show, by symbol, as the full list shows it. */
  earlierYields?: ReadonlyMap<string, number>;
  /** Each contract's last-update cue, by symbol, as the full list shows it (`lib/last-update.ts`). */
  lastUpdates?: ReadonlyMap<string, LastUpdateCue>;
  /** Opens the contract's detail screen (or its "no longer listed" screen). */
  onPress: (market: string, symbol: string) => void;
};

/**
 * The board's Pinned section, shown above the contract list: the selected market's pinned contracts
 * as the list shows them, then any pinned symbol the current file no longer lists, and a header for
 * the full list below.
 */
export const PinnedContracts = memo(function PinnedContracts({
  market,
  rows,
  earlierYields,
  lastUpdates,
  onPress,
}: Props) {
  return (
    <PinnedSection allHeader={ALL_CONTRACTS_HEADER} allHeaderTestID="all-contracts-header">
      {rows.map((pin) =>
        pin.kind === 'contract' ? (
          <PinnedContract
            key={pin.contract.symbol}
            marketKey={market.key}
            contract={pin.contract}
            priceDigits={market.priceDigits}
            earlierYield={earlierYields?.get(pin.contract.symbol) ?? null}
            lastUpdate={lastUpdates?.get(pin.contract.symbol) ?? null}
            onPress={onPress}
          />
        ) : (
          <UnlistedContract
            key={pin.row.symbol}
            marketKey={pin.row.market}
            symbol={pin.row.symbol}
            status={pin.row.status}
            accessibilityLabel={pin.row.accessibilityLabel}
            onPress={onPress}
          />
        ),
      )}
    </PinnedSection>
  );
});

type ContractProps = {
  marketKey: string;
  contract: Contract;
  priceDigits: number;
  earlierYield: number | null;
  lastUpdate: LastUpdateCue | null;
  onPress: (market: string, symbol: string) => void;
};

/** A pinned contract the file lists, drawn as the full list draws it; it opens the contract. */
const PinnedContract = memo(function PinnedContract({
  marketKey,
  contract,
  priceDigits,
  earlierYield,
  lastUpdate,
  onPress,
}: ContractProps) {
  const { symbol } = contract;
  const press = useCallback(() => onPress(marketKey, symbol), [onPress, marketKey, symbol]);
  return (
    <ContractRow
      contract={contract}
      priceDigits={priceDigits}
      earlierYield={earlierYield}
      lastUpdate={lastUpdate}
      onPress={press}
      testID="pinned-row"
    />
  );
});

type UnlistedProps = {
  marketKey: string;
  symbol: string;
  status: string;
  accessibilityLabel: string;
  onPress: (market: string, symbol: string) => void;
};

/** A pinned symbol the current file does not list; it opens the contract's "no longer listed" screen. */
const UnlistedContract = memo(function UnlistedContract({
  marketKey,
  symbol,
  status,
  accessibilityLabel,
  onPress,
}: UnlistedProps) {
  const press = useCallback(() => onPress(marketKey, symbol), [onPress, marketKey, symbol]);
  return (
    <UnlistedPinRow
      name={symbol}
      status={status}
      accessibilityLabel={accessibilityLabel}
      accessibilityHint="Shows contract details"
      nameTestID="contract-label"
      onPress={press}
    />
  );
});
