import { useTheme } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';

import { ContractRow } from '../components/ContractRow.tsx';
import { FreshnessBanner } from '../components/FreshnessBanner.tsx';
import { MarketSwitcher } from '../components/MarketSwitcher.tsx';
import { SpotHeader } from '../components/SpotHeader.tsx';
import { useMarket } from '../hooks/useMarket.ts';
import { useMarketPreference } from '../hooks/useMarketPreference.ts';
import { formatTimestamp } from '../lib/format.ts';
import { marketTabsOf, selectedMarketOf } from '../lib/market-select.ts';
import { freshnessBannerOf } from '../lib/market-state.ts';

export default function FuturesBoardScreen() {
  const { colors } = useTheme();
  const { view, refresh, now } = useMarket();
  const { preferredKey, loaded: preferenceLoaded, select } = useMarketPreference();
  const [pulling, setPulling] = useState(false);

  const onPull = useCallback(() => {
    setPulling(true);
    void refresh().then(() => setPulling(false));
  }, [refresh]);

  // The remembered market is read before the board shows, so it never opens on the wrong one first.
  if (view.kind === 'loading' || (view.kind === 'board' && !preferenceLoaded)) {
    return (
      <View style={styles.centered} testID="market-loading">
        <ActivityIndicator accessibilityLabel="Loading market data" />
      </View>
    );
  }

  if (view.kind === 'error') {
    return (
      <View style={styles.centered} testID="market-error">
        <Text style={[styles.errorMessage, { color: colors.text }]} accessibilityRole="alert">
          {view.message}
        </Text>
        <Pressable
          onPress={() => void refresh()}
          accessibilityRole="button"
          style={({ pressed }) => [styles.button, { backgroundColor: colors.primary }, pressed && styles.pressed]}
          testID="market-retry">
          <Text style={styles.buttonText}>Try again</Text>
        </Pressable>
      </View>
    );
  }

  const { snapshot } = view;
  const market = selectedMarketOf(snapshot, preferredKey);
  return (
    <FlatList
      contentInsetAdjustmentBehavior="automatic"
      data={market.contracts}
      keyExtractor={(contract) => contract.symbol}
      renderItem={({ item }) => <ContractRow contract={item} priceDigits={market.priceDigits} />}
      initialNumToRender={market.contracts.length}
      refreshControl={<RefreshControl refreshing={pulling} onRefresh={onPull} />}
      ListHeaderComponent={
        <>
          <MarketSwitcher tabs={marketTabsOf(snapshot, preferredKey)} onSelect={select} />
          <FreshnessBanner banner={freshnessBannerOf(snapshot, view.notice, now)} />
          <SpotHeader market={market} />
        </>
      }
      ListFooterComponent={
        <Text style={[styles.caption, { color: colors.text }]} testID="data-caption">
          Data from futuresyield, generated {formatTimestamp(snapshot.generatedAt)}.
        </Text>
      }
    />
  );
}

const styles = StyleSheet.create({
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 20 },
  errorMessage: { fontSize: 17, textAlign: 'center' },
  button: { borderRadius: 10, paddingHorizontal: 20, paddingVertical: 12 },
  buttonText: { color: '#FFFFFF', fontSize: 17, fontWeight: '600' },
  pressed: { opacity: 0.7 },
  caption: { fontSize: 12, opacity: 0.6, paddingHorizontal: 20, paddingVertical: 16 },
});
