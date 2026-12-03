import { Stack, useLocalSearchParams, useRouter, useTheme } from 'expo-router';
import { useCallback, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { DetailRow } from '../../../components/DetailRow.tsx';
import { FreshnessBanner } from '../../../components/FreshnessBanner.tsx';
import { MarketError, MarketLoading, MarketMessage } from '../../../components/MarketStatus.tsx';
import { useMarket } from '../../../hooks/useMarket.tsx';
import {
  contractDetailRows,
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
  const [pulling, setPulling] = useState(false);

  const onPull = useCallback(() => {
    setPulling(true);
    void refresh().then(() => setPulling(false));
  }, [refresh]);

  const backToBoard = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }, [router]);

  if (view.kind === 'loading') return <MarketLoading />;

  if (view.kind === 'error') {
    return <MarketError message={view.message} onRetry={() => void refresh()} />;
  }

  const { snapshot } = view;
  // Recomputed on every refresh, so a contract dropped while the screen is open shows the state below.
  const match = findContract(snapshot, param(params.market), param(params.symbol));
  if (match === null) {
    return (
      <>
        <Stack.Screen options={{ title: 'Contract' }} />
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

  const { market, contract } = match;
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      refreshControl={<RefreshControl refreshing={pulling} onRefresh={onPull} />}
      testID="contract-detail">
      <Stack.Screen options={{ title: contractDetailTitle(contract, market) }} />
      <FreshnessBanner banner={freshnessBannerOf(snapshot, view.notice, now)} />
      <View style={styles.spacer} />
      {contractDetailRows(contract, market).map((row) => (
        <DetailRow key={row.key} row={row} />
      ))}
      <Text style={[styles.caption, { color: colors.text }]} testID="data-caption">
        Data from futuresyield, generated {formatTimestamp(snapshot.generatedAt)}.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  spacer: { height: 8 },
  caption: { fontSize: 12, opacity: 0.6, paddingHorizontal: 20, paddingVertical: 16 },
});
