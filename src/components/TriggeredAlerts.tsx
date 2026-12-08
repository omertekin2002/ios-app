import { useTheme } from '../nav';
import { memo, useCallback } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { ALERTS_HEADING, type TriggeredAlertRow } from '../lib/alerts.ts';
import { SectionHeader } from './SectionHeader.tsx';

type Props = {
  /** Every alert past its threshold, in every market; the section is hidden when there are none. */
  rows: readonly TriggeredAlertRow[];
  /** Opens the contract's detail screen. */
  onPressContract: (market: string, symbol: string) => void;
  /** Opens the market's spot screen. */
  onPressSpot: (market: string) => void;
};

type RowProps = {
  row: TriggeredAlertRow;
  onPressContract: (market: string, symbol: string) => void;
  onPressSpot: (market: string) => void;
};

const AlertRow = memo(function AlertRow({ row, onPressContract, onPressSpot }: RowProps) {
  const { colors } = useTheme();
  const onPress = useCallback(() => {
    if (row.symbol === null) onPressSpot(row.market);
    else onPressContract(row.market, row.symbol);
  }, [row.market, row.symbol, onPressContract, onPressSpot]);
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        { borderBottomColor: colors.border },
        pressed && { backgroundColor: colors.border },
      ]}
      accessibilityRole="button"
      accessibilityLabel={row.accessibilityLabel}
      accessibilityHint={row.symbol === null ? 'Shows the spot price and its alert' : 'Shows contract details'}
      testID="alert-row">
      <Text style={[styles.text, { color: colors.text }]}>{row.text}</Text>
    </Pressable>
  );
});

/**
 * The board's "Alerts" section, below the freshness banner: one row per alert past its threshold, in
 * any market (not only the selected one), each reading its contract (or the market's spot), the
 * condition and the published value with its time, e.g. `USDTRYZ2026 · above 35.00% · 35.44% at 14:20`
 * or `USD/TRY spot · above 51.0000 · 51.2345 at 14:20`. A contract row opens the contract and a spot
 * row the spot screen. Nothing shows when no alert is past its threshold.
 */
export const TriggeredAlerts = memo(function TriggeredAlerts({ rows, onPressContract, onPressSpot }: Props) {
  if (rows.length === 0) return null;
  return (
    <View testID="alerts-section">
      <SectionHeader title={ALERTS_HEADING} spaced testID="alerts-heading" />
      {rows.map((row) => (
        <AlertRow
          key={row.symbol === null ? `${row.market}:spot` : `${row.market}/${row.symbol}`}
          row={row}
          onPressContract={onPressContract}
          onPressSpot={onPressSpot}
        />
      ))}
    </View>
  );
});

const styles = StyleSheet.create({
  row: {
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  text: { fontSize: 15, fontWeight: '600' },
});
