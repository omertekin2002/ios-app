import { useTheme } from '../nav';
import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import type { Market } from '../data/market/schema.ts';
import { useTextScale } from '../hooks/useTextScale.ts';
import { spotAccessibilityLabel } from '../lib/board.ts';
import { formatPrice, formatSignedPercent } from '../lib/format.ts';
import { changeColor } from './colors.ts';

/**
 * The chosen market's spot price and change. At the accessibility text sizes the change wraps under
 * the price, and the price (34 pt, the largest text in the app) shrinks only as far as it must to
 * stay on one line.
 */
export const SpotHeader = memo(function SpotHeader({ market }: { market: Market }) {
  const { colors } = useTheme();
  const { stacked } = useTextScale();
  return (
    <View
      style={styles.container}
      accessible
      accessibilityRole="header"
      accessibilityLabel={spotAccessibilityLabel(market)}
      testID="spot-header">
      <Text style={[styles.pair, { color: colors.text }]}>{market.pair}</Text>
      <View style={styles.priceLine}>
        <Text
          style={[styles.price, { color: colors.text }]}
          numberOfLines={stacked ? 1 : undefined}
          adjustsFontSizeToFit={stacked}
          testID="spot-last">
          {formatPrice(market.spot.last, market.priceDigits)}
        </Text>
        <Text style={[styles.change, { color: changeColor(market.spot.changePercent, colors.text) }]}>
          {formatSignedPercent(market.spot.changePercent)}
        </Text>
      </View>
      <Text style={[styles.caption, { color: colors.text }]}>Spot</Text>
    </View>
  );
});

const styles = StyleSheet.create({
  container: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 16 },
  pair: { fontSize: 15, fontWeight: '600', opacity: 0.7 },
  priceLine: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 10, marginTop: 4 },
  price: { fontSize: 34, fontWeight: '700', fontVariant: ['tabular-nums'] },
  change: { fontSize: 17, fontWeight: '600', fontVariant: ['tabular-nums'] },
  caption: { fontSize: 13, opacity: 0.6, marginTop: 2 },
});
