import { useTheme } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { FundRow as FundRowText } from '../lib/funds.ts';
import { changeColor } from './colors.ts';

type Props = {
  row: FundRowText;
  onPress: (code: string) => void;
  /** `fund-row` in the full list; the Pinned section passes its own. */
  testID?: string;
};

/**
 * One fund in the Funds tab (the full list or the Pinned section): code, name, umbrella, risk and
 * the chosen horizon's return, as published. Pressing it opens the fund's detail screen.
 */
export function FundRow({ row, onPress, testID = 'fund-row' }: Props) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={() => onPress(row.code)}
      style={({ pressed }) => [
        styles.row,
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
        <Text style={[styles.secondary, { color: colors.text }]} numberOfLines={1} testID="fund-name">
          {row.name}
        </Text>
        <Text style={[styles.secondary, { color: colors.text }]} numberOfLines={1}>
          <Text testID="fund-umbrella">{row.umbrella}</Text> · <Text testID="fund-risk">{row.risk}</Text>
        </Text>
      </View>
      <View style={styles.right}>
        <Text style={[styles.value, { color: changeColor(row.returnValue, colors.text) }]} testID="fund-return">
          {row.returnText}
        </Text>
        <Text style={[styles.secondary, { color: colors.text }]} testID="fund-horizon">
          {row.horizonLabel}
        </Text>
      </View>
    </Pressable>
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
  left: { flexShrink: 1, gap: 2 },
  right: { alignItems: 'flex-end', gap: 2 },
  code: { fontSize: 17, fontWeight: '600' },
  value: { fontSize: 17, fontWeight: '600', fontVariant: ['tabular-nums'] },
  secondary: { fontSize: 13, opacity: 0.6 },
});
