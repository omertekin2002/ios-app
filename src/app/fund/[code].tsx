import { Stack, useLocalSearchParams, useRouter, useTheme } from 'expo-router';
import { useCallback, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { DetailRow } from '../../components/DetailRow.tsx';
import { MarketLoading, MarketMessage } from '../../components/MarketStatus.tsx';
import { PriceChart } from '../../components/PriceChart.tsx';
import { useFunds } from '../../hooks/useFunds.tsx';
import { formatTimestamp } from '../../lib/format.ts';
import {
  findFund,
  FUND_NO_LONGER_LISTED,
  fundDetailHeader,
  fundDetailRows,
  fundDetailTitle,
} from '../../lib/fund-detail.ts';

/** A route parameter as one string (Expo Router gives an array for repeated parameters). */
function param(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

export default function FundDetailScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ code: string }>();
  // The same snapshot as the Funds tab: opening a fund from the list downloads nothing.
  const { view, refresh } = useFunds();
  const [pulling, setPulling] = useState(false);

  const onPull = useCallback(() => {
    setPulling(true);
    void refresh().then(() => setPulling(false));
  }, [refresh]);

  const backToFunds = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/funds');
  }, [router]);

  if (view.kind === 'loading') return <MarketLoading label="Loading fund data" testID="fund-detail-loading" />;

  if (view.kind === 'error') {
    return (
      <MarketMessage
        message={view.message}
        action="Try again"
        onAction={() => void refresh()}
        testID="fund-detail-error"
        actionTestID="fund-detail-retry"
      />
    );
  }

  const { snapshot } = view;
  // Recomputed on every refresh, so a fund dropped while the screen is open shows the state below.
  const fund = findFund(snapshot, param(params.code));
  if (fund === null) {
    return (
      <>
        <Stack.Screen options={{ title: 'Fund' }} />
        <MarketMessage
          message={FUND_NO_LONGER_LISTED}
          action="Back to funds"
          onAction={backToFunds}
          testID="fund-not-listed"
          actionTestID="fund-back"
        />
      </>
    );
  }

  const header = fundDetailHeader(fund);
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      refreshControl={<RefreshControl refreshing={pulling} onRefresh={onPull} />}
      testID="fund-detail">
      <Stack.Screen options={{ title: fundDetailTitle(fund) }} />
      {view.notice === null ? null : (
        <Text style={[styles.notice, { color: colors.text }]} testID="fund-detail-notice">
          {view.notice}
        </Text>
      )}
      <View style={styles.header} accessible accessibilityLabel={header.accessibilityLabel} testID="fund-detail-header">
        <Text style={[styles.name, { color: colors.text }]} testID="fund-detail-name">
          {header.name}
        </Text>
        <Text style={[styles.secondary, { color: colors.text }]}>
          <Text testID="fund-detail-umbrella">{header.umbrella}</Text> ·{' '}
          <Text testID="fund-detail-risk">{header.risk}</Text>
        </Text>
      </View>
      <PriceChart series={fund.priceHistory} />
      {fundDetailRows(fund).map((row) => (
        <DetailRow key={row.key} row={row} />
      ))}
      <Text style={[styles.caption, { color: colors.text }]} testID="fund-detail-caption">
        Data from fund-returns (TEFAS), fetched {formatTimestamp(snapshot.fetchedAt)}.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  notice: { fontSize: 13, opacity: 0.8, paddingHorizontal: 20, paddingTop: 8 },
  header: { gap: 4, paddingHorizontal: 20, paddingTop: 12, paddingBottom: 12 },
  name: { fontSize: 17, fontWeight: '600' },
  secondary: { fontSize: 13, opacity: 0.6 },
  caption: { fontSize: 12, opacity: 0.6, paddingHorizontal: 20, paddingVertical: 16 },
});
