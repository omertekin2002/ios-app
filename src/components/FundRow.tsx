import { useTheme } from '../nav';
import { memo, useCallback } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useTextScale } from '../hooks/useTextScale.ts';
import type { FundRow as FundRowText } from '../lib/funds.ts';
import { changeColor } from './colors.ts';

/** The name and umbrella lines' font size, which their whole-word cap follows. */
const SECONDARY_SIZE = 13;

type Props = {
  row: FundRowText;
  onPress: (code: string) => void;
  /** `fund-row` in the full list; the Pinned section passes its own. */
  testID?: string;
};

/**
 * One fund in the Funds tab (the full list or the Pinned section): code, name, umbrella, risk and
 * the chosen horizon's return, as published. Pressing it opens the fund's detail screen.
 *
 * At the accessibility text sizes the return goes under the name, full width, and the name and
 * umbrella wrap instead of being cut to one line.
 *
 * The list builds its rows afresh for each search, filter or horizon, so a row re-renders only when
 * one of its texts changed, not whenever its object is new.
 */
export const FundRow = memo(function FundRow({ row, onPress, testID = 'fund-row' }: Props) {
  const { colors } = useTheme();
  const { stacked, wholeWordCap } = useTextScale();
  const { code } = row;
  const press = useCallback(() => onPress(code), [onPress, code]);
  // One line each at the standard sizes; every line it needs at the accessibility sizes.
  const lines = stacked ? undefined : 1;
  return (
    <Pressable
      onPress={press}
      style={({ pressed }) => [
        styles.row,
        stacked && styles.stackedRow,
        { borderBottomColor: colors.border },
        pressed && { backgroundColor: colors.border },
      ]}
      accessibilityRole="button"
      accessibilityLabel={row.accessibilityLabel}
      accessibilityHint="Shows fund details"
      testID={testID}>
      <View style={styles.left}>
        <Text style={[styles.code, { color: colors.text }]} testID="fund-code">
          {row.code}
        </Text>
        <Text
          style={[styles.secondary, { color: colors.text }]}
          numberOfLines={lines}
          maxFontSizeMultiplier={stacked ? wholeWordCap(row.name, SECONDARY_SIZE) : undefined}
          testID="fund-name">
          {row.name}
        </Text>
        <Text
          style={[styles.secondary, { color: colors.text }]}
          numberOfLines={lines}
          maxFontSizeMultiplier={stacked ? wholeWordCap(row.umbrella, SECONDARY_SIZE) : undefined}>
          <Text testID="fund-umbrella">{row.umbrella}</Text> · <Text testID="fund-risk">{row.risk}</Text>
        </Text>
      </View>
      <View style={stacked ? styles.under : styles.right}>
        <Text style={[styles.value, { color: changeColor(row.returnValue, colors.text) }]} testID="fund-return">
          {row.returnText}
        </Text>
        <Text style={[styles.secondary, { color: colors.text }]} testID="fund-horizon">
          {row.horizonLabel}
        </Text>
      </View>
    </Pressable>
  );
}, sameProps);

function sameProps(previous: Props, next: Props): boolean {
  return previous.onPress === next.onPress && previous.testID === next.testID && sameFields(previous.row, next.row);
}

/** Whether two rows show the same texts: every field of a {@link FundRowText}, compared directly. */
function sameFields(a: FundRowText, b: FundRowText): boolean {
  return (
    a === b ||
    (a.code === b.code &&
      a.name === b.name &&
      a.umbrella === b.umbrella &&
      a.risk === b.risk &&
      a.returnText === b.returnText &&
      Object.is(a.returnValue, b.returnValue) &&
      a.horizonLabel === b.horizonLabel &&
      a.accessibilityLabel === b.accessibilityLabel)
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  // At the accessibility sizes: code, name and umbrella, then the return underneath, left-aligned.
  stackedRow: { flexDirection: 'column', alignItems: 'stretch', gap: 4 },
  left: { flexShrink: 1, gap: 2 },
  right: { alignItems: 'flex-end', gap: 2 },
  under: { alignItems: 'flex-start', gap: 2 },
  code: { fontSize: 17, fontWeight: '600' },
  value: { fontSize: 17, fontWeight: '600', fontVariant: ['tabular-nums'] },
  secondary: { fontSize: SECONDARY_SIZE, opacity: 0.6 },
});
