import { Stack, useLocalSearchParams, useRouter, useTheme } from '../../../nav';
import { useCallback, useMemo, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { DetailRow } from '../../../components/DetailRow.tsx';
import { MarketFreshnessBanner } from '../../../components/FreshnessBanner.tsx';
import { MarketError, MarketLoading, MarketMessage } from '../../../components/MarketStatus.tsx';
import { PinButton } from '../../../components/PinButton.tsx';
import { SectionHeader } from '../../../components/SectionHeader.tsx';
import { useMarket } from '../../../hooks/useMarket.tsx';
import { useContractPins } from '../../../hooks/usePins.tsx';
import {
  contractDetailGroups,
  contractDetailTitle,
  findContract,
  NO_LONGER_LISTED,
} from '../../../lib/contract-detail.ts';
import { formatTimestamp } from '../../../lib/format.ts';

/** A route parameter as one string (Expo Router gives an array for repeated parameters). */
function param(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

export default function ContractDetailScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ market: string; symbol: string }>();
  const { view, refresh } = useMarket();
  const { isPinned, togglePin } = useContractPins();
  const [pulling, setPulling] = useState(false);

  const onPull = useCallback(() => {
    setPulling(true);
    void refresh().then(() => setPulling(false));
  }, [refresh]);

  const retry = useCallback(() => void refresh(), [refresh]);

  const backToBoard = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }, [router]);

  const snapshot = view.kind === 'board' ? view.snapshot : null;
  const marketKey = param(params.market);
  const symbol = param(params.symbol);
  // Recomputed on every refresh, so a contract dropped while the screen is open shows the state below.
  const match = useMemo(
    () => (snapshot === null ? null : findContract(snapshot, marketKey, symbol)),
    [snapshot, marketKey, symbol],
  );

  // Also on the "no longer listed" state, so a pin whose contract dropped out of the file can be
  // removed. Made again only when the pin changes, so the native header isn't updated on every render.
  const pinned = isPinned(marketKey, symbol);
  const onTogglePin = useCallback(() => togglePin(marketKey, symbol), [togglePin, marketKey, symbol]);
  const pinButton = useCallback(
    () => <PinButton name={symbol} pinned={pinned} onToggle={onTogglePin} testID="contract-pin" />,
    [symbol, pinned, onTogglePin],
  );
  const headerRight = marketKey === '' || symbol === '' ? undefined : pinButton;
  const title = match === null ? 'Contract' : contractDetailTitle(match.contract, match.market);
  const screenOptions = useMemo(() => ({ title, headerRight }), [title, headerRight]);

  // Built once per contract and refresh: a pin toggle or a pull to refresh re-renders none of the rows.
  const groups = useMemo(
    () =>
      match === null
        ? null
        : contractDetailGroups(match.contract, match.market).map((group, index) => (
            <View key={group.key} testID={`detail-group-${group.key}`}>
              <SectionHeader title={group.heading} spaced={index > 0} testID={`detail-heading-${group.key}`} />
              {group.rows.map((row) => (
                <DetailRow key={row.key} row={row} />
              ))}
            </View>
          )),
    [match],
  );
  const refreshControl = useMemo(
    () => <RefreshControl refreshing={pulling} onRefresh={onPull} />,
    [pulling, onPull],
  );

  if (view.kind === 'loading') return <MarketLoading />;

  if (view.kind === 'error') {
    return <MarketError message={view.message} onRetry={retry} />;
  }

  if (match === null) {
    return (
      <>
        <Stack.Screen options={screenOptions} />
        <MarketMessage
          message={NO_LONGER_LISTED}
          action="Back to the board"
          onAction={backToBoard}
          testID="contract-not-listed"
          actionTestID="contract-back"
        />
      </>
    );
  }

  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" refreshControl={refreshControl} testID="contract-detail">
      <Stack.Screen options={screenOptions} />
      <MarketFreshnessBanner snapshot={view.snapshot} notice={view.notice} />
      {groups}
      <Text style={[styles.caption, { color: colors.text }]} testID="data-caption">
        Data from futuresyield, generated {formatTimestamp(view.snapshot.generatedAt)}.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  caption: { fontSize: 12, opacity: 0.6, paddingHorizontal: 20, paddingVertical: 16 },
});
