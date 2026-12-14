import { useTheme } from '../nav';
import { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { Contract } from '../data/market/schema.ts';
import { useTextScale } from '../hooks/useTextScale.ts';
import { contractAccessibilityLabel, isAvailable } from '../lib/board.ts';
import { formatDays, formatPercent, formatPrice, formatSignedPercent } from '../lib/format.ts';
import type { LastUpdateCue } from '../lib/last-update.ts';
import { earlierYieldText } from '../lib/seen-yields.ts';
import { changeColor } from './colors.ts';

type Props = {
  contract: Contract;
  priceDigits: number;
  onPress: () => void;
  /**
   * The contract's earlier published annual yield, when the one shown now reads differently from
   * the one the user last saw (`lib/seen-yields.ts`); shown as "was 35.12% / yr" under the yield.
   */
  earlierYield?: number | null;
  /**
   * The contract's last published update, when it is from an earlier Istanbul day than the file's
   * market date (`lib/last-update.ts`); shown as "Last update Fri 18:09" under the days to maturity.
   */
  lastUpdate?: LastUpdateCue | null;
  /** `contract-row` in the full list; the Pinned section passes its own. */
  testID?: string;
};

/**
 * One contract on the board (the full list or the Pinned section); pressing it opens the contract's
 * detail screen. The price line shows the last price and the contract's published change (coloured as
 * the spot header's, "—" when none is published). Under the annual yield, a row whose yield moved since
 * the user last looked shows the earlier published one ("was 35.12% / yr"). Under the days to maturity,
 * a contract last updated on an earlier day than the file's market date says when ("Last update Fri
 * 18:09"), and VoiceOver ends the row's label with it. At the accessibility
 * text sizes the price and yields go under the label, full width, and the change wraps under the
 * price rather than truncating it.
 *
 * Memoized: a row re-renders only when its contract, digits, earlier yield, last-update cue, handler or test ID change, so a
 * refresh that keeps a contract's object, or a re-render of the board above it, skips it.
 */
export const ContractRow = memo(function ContractRow({
  contract,
  priceDigits,
  onPress,
  earlierYield = null,
  lastUpdate = null,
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
      accessibilityLabel={contractAccessibilityLabel(contract, priceDigits, earlierYield, lastUpdate)}
      accessibilityHint="Shows contract details"
      testID={testID}>
      <View style={styles.left}>
        <View style={styles.labelLine}>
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
        {lastUpdate === null ? null : (
          <Text style={[styles.secondary, { color: colors.text }]} testID="contract-last-update">
            {lastUpdate.text}
          </Text>
        )}
      </View>
      <View style={stacked ? styles.under : styles.right}>
        <View style={[styles.priceLine, stacked ? styles.wrap : styles.priceLineEnd]}>
          <Text style={[styles.price, { color: colors.text }, !available && styles.muted]}>
            {formatPrice(contract.last, priceDigits)}
          </Text>
          <Text
            style={[
              styles.change,
              { color: changeColor(contract.changePercent, colors.text) },
              !available && styles.muted,
            ]}
            testID="contract-change">
            {formatSignedPercent(contract.changePercent)}
          </Text>
        </View>
        <Text style={[styles.secondary, { color: colors.text }]}>
          {formatPercent(contract.annualizedYieldPercent)} / yr
        </Text>
        {earlierYield === null ? null : (
          <Text style={[styles.secondary, { color: colors.text }]} testID="contract-earlier-yield">
            {earlierYieldText(earlierYield)}
          </Text>
        )}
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
    // Keeps the label clear of the price line, which grows with the text size.
    columnGap: 12,
  },
  // At the accessibility sizes: label, then price and yield underneath, left-aligned.
  stackedRow: { flexDirection: 'column', alignItems: 'stretch', gap: 4 },
  left: { flexShrink: 1, gap: 2 },
  right: { alignItems: 'flex-end', gap: 2 },
  under: { alignItems: 'flex-start', gap: 2 },
  wrap: { flexWrap: 'wrap' },
  // A status tag wraps under the label rather than squeezing it when the price line is wide.
  labelLine: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  label: { fontSize: 17, fontWeight: '600' },
  // The price and its published change on one line, on one baseline.
  priceLine: { flexDirection: 'row', alignItems: 'baseline', columnGap: 8 },
  priceLineEnd: { justifyContent: 'flex-end' },
  price: { fontSize: 17, fontWeight: '600', fontVariant: ['tabular-nums'] },
  change: { fontSize: 15, fontWeight: '600', fontVariant: ['tabular-nums'] },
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
