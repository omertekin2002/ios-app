import { useTheme } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, Text } from 'react-native';

import { FundRow } from '../../components/FundRow.tsx';
import { MarketLoading, MarketMessage } from '../../components/MarketStatus.tsx';
import { useFunds } from '../../hooks/useFunds.ts';
import { formatTimestamp } from '../../lib/format.ts';
import { fundRowsOf } from '../../lib/funds.ts';

export default function FundsScreen() {
  const { colors } = useTheme();
  const { view, refresh } = useFunds();
  const [pulling, setPulling] = useState(false);
  const snapshot = view.kind === 'list' ? view.snapshot : null;
  const rows = useMemo(() => (snapshot === null ? [] : fundRowsOf(snapshot)), [snapshot]);

  const onPull = useCallback(() => {
    setPulling(true);
    void refresh().then(() => setPulling(false));
  }, [refresh]);

  if (view.kind === 'loading') return <MarketLoading label="Loading fund data" testID="funds-loading" />;

  if (view.kind === 'error') {
    return (
      <MarketMessage
        message={view.message}
        action="Try again"
        onAction={() => void refresh()}
        testID="funds-error"
        actionTestID="funds-retry"
      />
    );
  }

  return (
    <FlatList
      contentInsetAdjustmentBehavior="automatic"
      data={rows}
      keyExtractor={(row) => row.code}
      renderItem={({ item }) => <FundRow row={item} />}
      refreshControl={<RefreshControl refreshing={pulling} onRefresh={onPull} />}
      ListHeaderComponent={
        view.notice === null ? undefined : (
          <Text style={[styles.notice, { color: colors.text }]} testID="funds-notice">
            {view.notice}
          </Text>
        )
      }
      ListFooterComponent={
        <Text style={[styles.caption, { color: colors.text }]} testID="funds-caption">
          Data from fund-returns (TEFAS), fetched {formatTimestamp(view.snapshot.fetchedAt)}.
        </Text>
      }
    />
  );
}

const styles = StyleSheet.create({
  notice: { fontSize: 13, opacity: 0.8, paddingHorizontal: 20, paddingVertical: 8 },
  caption: { fontSize: 12, opacity: 0.6, paddingHorizontal: 20, paddingVertical: 16 },
});
