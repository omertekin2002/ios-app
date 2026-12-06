import { useTheme } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { ALERTS_HEADING, type TriggeredAlertRow } from '../lib/alerts.ts';
import { SectionHeader } from './SectionHeader.tsx';

type Props = {
  /** Every alert past its threshold, in every market; the section is hidden when there are none. */
  rows: readonly TriggeredAlertRow[];
  /** Opens the contract's detail screen. */
  onPress: (market: string, symbol: string) => void;
};

/**
 * The board's "Alerts" section, below the freshness banner: one row per contract alert past its
 * threshold, in any market (not only the selected one), each reading its symbol, the condition and
 * the published yield with its time, e.g. `USDTRYZ2026 · above 35.00% · 35.44% at 14:20`. Nothing
 * shows when no alert is past its threshold.
 */
export function TriggeredAlerts({ rows, onPress }: Props) {
  const { colors } = useTheme();
  if (rows.length === 0) return null;
  return (
    <View testID="alerts-section">
      <SectionHeader title={ALERTS_HEADING} spaced testID="alerts-heading" />
      {rows.map((row) => (
        <Pressable
          key={`${row.market}/${row.symbol}`}
          onPress={() => onPress(row.market, row.symbol)}
          style={({ pressed }) => [
            styles.row,
            { borderBottomColor: colors.border },
            pressed && { backgroundColor: colors.border },
          ]}
          accessibilityRole="button"
          accessibilityLabel={row.accessibilityLabel}
          accessibilityHint="Shows contract details"
          testID="alert-row">
          <Text style={[styles.text, { color: colors.text }]}>{row.text}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  text: { fontSize: 15, fontWeight: '600' },
});
