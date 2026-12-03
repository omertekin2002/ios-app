import { useTheme } from 'expo-router';
import { FlatList, StyleSheet, Text } from 'react-native';

import { ContractRow } from '../components/ContractRow.tsx';
import { SpotHeader } from '../components/SpotHeader.tsx';
import { bundledSnapshot } from '../data/market/bundled.ts';
import { defaultMarketOf } from '../data/market/schema.ts';
import { formatTimestamp } from '../lib/format.ts';

const market = defaultMarketOf(bundledSnapshot);

export default function FuturesBoardScreen() {
  const { colors } = useTheme();
  return (
    <FlatList
      contentInsetAdjustmentBehavior="automatic"
      data={market.contracts}
      keyExtractor={(contract) => contract.symbol}
      renderItem={({ item }) => <ContractRow contract={item} priceDigits={market.priceDigits} />}
      initialNumToRender={market.contracts.length}
      ListHeaderComponent={<SpotHeader market={market} />}
      ListFooterComponent={
        <Text style={[styles.caption, { color: colors.text }]} testID="data-caption">
          Bundled sample data, not live prices. Generated{' '}
          {formatTimestamp(bundledSnapshot.generatedAt)}.
        </Text>
      }
    />
  );
}

const styles = StyleSheet.create({
  caption: { fontSize: 12, opacity: 0.6, paddingHorizontal: 20, paddingVertical: 16 },
});
