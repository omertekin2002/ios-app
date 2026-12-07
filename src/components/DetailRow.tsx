import { useTheme } from '../nav';
import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useTextScale } from '../hooks/useTextScale.ts';
import type { DetailRow as Row } from '../lib/contract-detail.ts';

/** The value's font size, which its whole-word cap follows. */
const VALUE_SIZE = 17;

type Props = { row: Row };

/**
 * One label and value on a detail screen (contract or fund), read by VoiceOver as one element. At
 * the accessibility text sizes the value goes under the label, full width, and grows only as far as
 * its longest word (e.g. a date or a long number) still fits a line, so it never breaks mid-word.
 *
 * The screens build their rows afresh on every render (a clock tick, a refresh), so a row re-renders
 * only when one of its texts changed, not whenever its object is new.
 */
export const DetailRow = memo(function DetailRow({ row }: Props) {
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
}, sameProps);

function sameProps(previous: Props, next: Props): boolean {
  return sameFields(previous.row, next.row);
}

/** Whether two flat records hold the same values (compared with `Object.is`), key for key. */
function sameFields(a: object, b: object): boolean {
  if (a === b) return true;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every(
    (key) =>
      Object.prototype.hasOwnProperty.call(b, key) &&
      Object.is((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]),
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
