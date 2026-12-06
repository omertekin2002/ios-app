import { Stack, useLocalSearchParams, useRouter, useTheme } from 'expo-router';
import { useCallback, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { AlertEditor } from '../../../components/AlertEditor.tsx';
import { ContractHistory } from '../../../components/ContractHistory.tsx';
import { DetailRow } from '../../../components/DetailRow.tsx';
import { FreshnessBanner } from '../../../components/FreshnessBanner.tsx';
import { MarketError, MarketLoading, MarketMessage } from '../../../components/MarketStatus.tsx';
import { PinButton } from '../../../components/PinButton.tsx';
import { SectionHeader } from '../../../components/SectionHeader.tsx';
import { useRefreshContractHistory } from '../../../hooks/useContractHistory.tsx';
import { useMarket } from '../../../hooks/useMarket.tsx';
import { useContractPins } from '../../../hooks/usePins.tsx';
import {
  contractDetailGroups,
  contractDetailTitle,
  findContract,
  NO_LONGER_LISTED,
} from '../../../lib/contract-detail.ts';
import { formatTimestamp } from '../../../lib/format.ts';
import { freshnessBannerOf } from '../../../lib/market-state.ts';

/** A route parameter as one string (Expo Router gives an array for repeated parameters). */
function param(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

export default function ContractDetailScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ market: string; symbol: string }>();
  const { view, refresh, now } = useMarket();
  const { isPinned, togglePin } = useContractPins();
  const refreshHistory = useRefreshContractHistory();
  const [pulling, setPulling] = useState(false);
  const marketKey = param(params.market);
  const symbol = param(params.symbol);

  // Pull to refresh also refreshes the market's history archive (its section has already loaded it).
  const onPull = useCallback(() => {
    setPulling(true);
    void Promise.all([refresh(), refreshHistory(marketKey)]).then(() => setPulling(false));
  }, [refresh, refreshHistory, marketKey]);

  const backToBoard = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }, [router]);

  if (view.kind === 'loading') return <MarketLoading />;

  if (view.kind === 'error') {
    return <MarketError message={view.message} onRetry={() => void refresh()} />;
  }

  const { snapshot } = view;
  // Also on the "no longer listed" state, so a pin whose contract dropped out of the file can be removed.
  const headerRight =
    marketKey === '' || symbol === ''
      ? undefined
      : () => (
          <PinButton
            name={symbol}
            pinned={isPinned(marketKey, symbol)}
            onToggle={() => togglePin(marketKey, symbol)}
            testID="contract-pin"
          />
        );
  // Recomputed on every refresh, so a contract dropped while the screen is open shows the state below.
  const match = findContract(snapshot, marketKey, symbol);
  if (match === null) {
    return (
      <>
        <Stack.Screen options={{ title: 'Contract', headerRight }} />
        {/* Scrolls, so a saved alert's status stays readable at the largest text sizes. */}
        <ScrollView contentContainerStyle={styles.unlisted} testID="contract-not-listed-scroll">
          <MarketMessage
            message={NO_LONGER_LISTED}
            action="Back to the board"
            onAction={backToBoard}
            testID="contract-not-listed"
            actionTestID="contract-back"
          />
          {/* A saved alert stays when its contract leaves the file; it shows here and can be removed. */}
          {marketKey === '' || symbol === '' ? null : (
            <View style={styles.unlistedAlert}>
              <AlertEditor
                target={{ kind: 'contract', market: marketKey, symbol }}
                reference={snapshot.generatedAt}
                editable={false}
              />
            </View>
          )}
        </ScrollView>
      </>
    );
  }

  const { market, contract } = match;
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      // A tap on Save or Remove while the keyboard is up presses the button (and keeps the keyboard).
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
      refreshControl={<RefreshControl refreshing={pulling} onRefresh={onPull} />}
      testID="contract-detail">
      <Stack.Screen options={{ title: contractDetailTitle(contract, market), headerRight }} />
      <FreshnessBanner banner={freshnessBannerOf(snapshot, view.notice, now)} />
      <ContractHistory market={market.key} symbol={contract.symbol} />
      {/* Below the History chart, outside its touch area. */}
      <AlertEditor target={{ kind: 'contract', market: market.key, symbol: contract.symbol }} reference={snapshot.generatedAt} />
      {contractDetailGroups(contract, market).map((group) => (
        <View key={group.key} testID={`detail-group-${group.key}`}>
          <SectionHeader title={group.heading} spaced testID={`detail-heading-${group.key}`} />
          {group.rows.map((row) => (
            <DetailRow key={row.key} row={row} />
          ))}
        </View>
      ))}
      <Text style={[styles.caption, { color: colors.text }]} testID="data-caption">
        Data from futuresyield, generated {formatTimestamp(snapshot.generatedAt)}.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  caption: { fontSize: 12, opacity: 0.6, paddingHorizontal: 20, paddingVertical: 16 },
  // The message stays centred in the space the alert leaves.
  unlisted: { flexGrow: 1 },
  unlistedAlert: { paddingBottom: 32 },
});
