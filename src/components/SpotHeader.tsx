import { useTheme } from 'expo-router';
import { Pressable, StyleSheet, Text, View, type ColorValue } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import type { Market } from '../data/market/schema.ts';
import { useTextScale } from '../hooks/useTextScale.ts';
import type { SpotAlertButton } from '../lib/alerts.ts';
import { spotAccessibilityLabel } from '../lib/board.ts';
import { formatPrice, formatSignedPercent } from '../lib/format.ts';
import { changeColor } from './colors.ts';

type Props = {
  market: Market;
  /**
   * The board's spot alert button under the price ("Spot alert", or "Alert: above 51.0000" when one
   * is set), which opens the spot screen. Absent on the spot screen itself.
   */
  alertButton?: SpotAlertButton & { onPress: () => void };
};

/** A bell, filled when an alert is set. */
function BellIcon({ color, filled }: { color: ColorValue; filled: boolean }) {
  return (
    <Svg width={15} height={15} viewBox="0 0 24 24" fill="none">
      <Path
        d="M18 8 A6 6 0 0 0 6 8 C6 15 3 17 3 17 H21 C21 17 18 15 18 8 Z"
        stroke={color}
        fill={filled ? color : 'none'}
        strokeWidth={2}
        strokeLinejoin="round"
      />
      <Path d="M10 21 A2.2 2.2 0 0 0 14 21" stroke={color} strokeWidth={2} strokeLinecap="round" />
    </Svg>
  );
}

/**
 * The chosen market's spot price and change, a VoiceOver heading. At the accessibility text sizes the
 * change wraps under the price, and the price (34 pt, the largest text in the app) shrinks only as far
 * as it must to stay on one line. On the board, a separate spot alert button sits under it, outside
 * the heading.
 */
export function SpotHeader({ market, alertButton }: Props) {
  const { colors } = useTheme();
  const { stacked } = useTextScale();
  return (
    <View style={styles.container}>
      <View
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
      {alertButton === undefined ? null : (
        <Pressable
          onPress={alertButton.onPress}
          accessibilityRole="button"
          accessibilityLabel={alertButton.accessibilityLabel}
          hitSlop={6}
          style={({ pressed }) => [styles.alertButton, { borderColor: colors.border }, pressed && styles.pressed]}
          testID="spot-alert-button">
          <BellIcon color={colors.primary} filled={alertButton.set} />
          <Text style={[styles.alertText, { color: colors.primary }]}>{alertButton.text}</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 16 },
  pair: { fontSize: 15, fontWeight: '600', opacity: 0.7 },
  priceLine: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 10, marginTop: 4 },
  price: { fontSize: 34, fontWeight: '700', fontVariant: ['tabular-nums'] },
  change: { fontSize: 17, fontWeight: '600', fontVariant: ['tabular-nums'] },
  caption: { fontSize: 13, opacity: 0.6, marginTop: 2 },
  alertButton: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    marginTop: 10,
    minHeight: 32,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
  },
  alertText: { fontSize: 15, fontWeight: '600', flexShrink: 1 },
  pressed: { opacity: 0.6 },
});
