import { useTheme } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { useTextScale } from '../hooks/useTextScale.ts';
import type { DetailRow as Row } from '../lib/contract-detail.ts';

/** The value's font size, which its whole-word cap follows. */
const VALUE_SIZE = 17;

/**
 * One label and value on a detail screen (contract or fund), read by VoiceOver as one element. At
 * the accessibility text sizes the value goes under the label, full width, and grows only as far as
 * its longest word (e.g. a date or a long number) still fits a line, so it never breaks mid-word.
 */
export function DetailRow({ row }: { row: Row }) {
  const { colors } = useTheme();
  const { stacked, wholeWordCap } = useTextScale();
  return (
    <View
      style={[styles.row, stacked && styles.stackedRow, { borderBottomColor: colors.border }]}
      accessible
      accessibilityLabel={row.accessibilityLabel}
      testID={`detail-row-${row.key}`}>
      <Text style={[styles.label, { color: colors.text }]}>{row.label}</Text>
      <Text
        style={[styles.value, stacked && styles.valueUnder, { color: colors.text }]}
        // Beside the label the value has less room, but there it is never larger than XXXL.
        maxFontSizeMultiplier={stacked ? wholeWordCap(row.value, VALUE_SIZE) : undefined}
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
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  stackedRow: { flexDirection: 'column', alignItems: 'stretch', gap: 4 },
  label: { fontSize: 15, opacity: 0.7 },
  value: { flexShrink: 1, fontSize: VALUE_SIZE, fontWeight: '600', textAlign: 'right', fontVariant: ['tabular-nums'] },
  valueUnder: { textAlign: 'left' },
});
