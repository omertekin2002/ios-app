import { useTheme } from '../nav';
import { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { Contract } from '../data/market/schema.ts';
import { useTextScale } from '../hooks/useTextScale.ts';
import { contractAccessibilityLabel, isAvailable } from '../lib/board.ts';
import { formatDays, formatPercent, formatPrice } from '../lib/format.ts';

type Props = {
  contract: Contract;
  priceDigits: number;
  onPress: () => void;
  /** `contract-row` in the full list; the Pinned section passes its own. */
  testID?: string;
};

/**
 * One contract on the board (the full list or the Pinned section); pressing it opens the contract's
 * detail screen. At the accessibility text sizes the price and yield go under the label, full width.
 *
 * Memoized: a row re-renders only when its contract, digits, handler or test ID change, so a
 * refresh that keeps a contract's object, or a re-render of the board above it, skips it.
 */
export const ContractRow = memo(function ContractRow({
  contract,
  priceDigits,
  onPress,
  testID = 'contract-row',
}: Props) {
  const { colors } = useTheme();
  const { stacked } = useTextScale();
  const available = isAvailable(contract);
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        stacked && styles.stackedRow,
        { borderBottomColor: colors.border },
        pressed && { backgroundColor: colors.border },
      ]}
      accessibilityRole="button"
      accessibilityLabel={contractAccessibilityLabel(contract, priceDigits)}
      accessibilityHint="Shows contract details"
      testID={testID}>
      <View style={styles.left}>
        <View style={[styles.labelLine, stacked && styles.wrap]}>
          <Text style={[styles.label, { color: colors.text }]} testID="contract-label">
            {contract.label}
          </Text>
          {available ? null : (
            <Text style={[styles.tag, { color: colors.text, borderColor: colors.border }]} testID="contract-status">
              {contract.status}
            </Text>
          )}
        </View>
        <Text style={[styles.secondary, { color: colors.text }]}>
          {formatDays(contract.daysToMaturity)}
        </Text>
      </View>
      <View style={stacked ? styles.under : styles.right}>
        <Text style={[styles.price, { color: colors.text }, !available && styles.muted]}>
          {formatPrice(contract.last, priceDigits)}
        </Text>
        <Text style={[styles.secondary, { color: colors.text }]}>
          {formatPercent(contract.annualizedYieldPercent)} / yr
        </Text>
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  // At the accessibility sizes: label, then price and yield underneath, left-aligned.
  stackedRow: { flexDirection: 'column', alignItems: 'stretch', gap: 4 },
  left: { flexShrink: 1, gap: 2 },
  right: { alignItems: 'flex-end', gap: 2 },
  under: { alignItems: 'flex-start', gap: 2 },
  wrap: { flexWrap: 'wrap' },
  labelLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  label: { fontSize: 17, fontWeight: '600' },
  price: { fontSize: 17, fontWeight: '600', fontVariant: ['tabular-nums'] },
  secondary: { fontSize: 13, opacity: 0.6, fontVariant: ['tabular-nums'] },
  muted: { opacity: 0.4 },
  tag: {
    fontSize: 11,
    opacity: 0.6,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 4,
    paddingHorizontal: 5,
    paddingVertical: 1,
    overflow: 'hidden',
  },
});
