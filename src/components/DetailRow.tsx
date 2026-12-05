import { useTheme } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { useTextScale } from '../hooks/useTextScale.ts';
import type { DetailRow as Row } from '../lib/contract-detail.ts';
import { wordsFitLine } from '../lib/text-scale.ts';

/** The value's font size and the row's side margins, which the stacked value's line width follows. */
const VALUE_SIZE = 17;
const SIDE_PADDING = 20;

/**
 * One label and value on a detail screen (contract or fund), read by VoiceOver as one element. At
 * the accessibility text sizes the value goes under the label, full width; a value with a word too
 * long for the line (e.g. a date or a long number) shrinks onto one line rather than break mid-word.
 */
export function DetailRow({ row }: { row: Row }) {
  const { colors } = useTheme();
  const { stacked, fontScale, windowWidth } = useTextScale();
  const shrink = stacked && !wordsFitLine(row.value, VALUE_SIZE, fontScale, windowWidth - 2 * SIDE_PADDING);
  return (
    <View
      style={[styles.row, stacked && styles.stackedRow, { borderBottomColor: colors.border }]}
      accessible
      accessibilityLabel={row.accessibilityLabel}
      testID={`detail-row-${row.key}`}>
      <Text style={[styles.label, { color: colors.text }]}>{row.label}</Text>
      <Text
        style={[styles.value, stacked && styles.valueUnder, { color: colors.text }]}
        numberOfLines={shrink ? 1 : undefined}
        adjustsFontSizeToFit={shrink}
        testID={`detail-value-${row.key}`}>
        {row.value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 16,
    paddingHorizontal: SIDE_PADDING,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  stackedRow: { flexDirection: 'column', alignItems: 'stretch', gap: 4 },
  label: { fontSize: 15, opacity: 0.7 },
  value: { flexShrink: 1, fontSize: VALUE_SIZE, fontWeight: '600', textAlign: 'right', fontVariant: ['tabular-nums'] },
  valueUnder: { textAlign: 'left' },
});
