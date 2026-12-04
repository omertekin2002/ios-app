import { useTheme } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { ALL_FUNDS_HEADER, PINNED_HEADER, type PinnedRow, type UnlistedPinRow } from '../lib/pins.ts';
import { FundRow } from './FundRow.tsx';

type Props = { rows: readonly PinnedRow[]; onPress: (code: string) => void };

/**
 * The Funds tab's Pinned section, shown above the full list: the pinned funds as the list shows
 * them, then any pinned code the current file no longer lists, and a header for the full list
 * below. Each row opens the fund's detail screen.
 */
export function PinnedFunds({ rows, onPress }: Props) {
  const { colors } = useTheme();
  return (
    <View testID="pinned-section">
      <Text
        style={[styles.header, { color: colors.text }]}
        accessibilityRole="header"
        testID="pinned-header">
        {PINNED_HEADER}
      </Text>
      {rows.map((pin) =>
        pin.kind === 'fund' ? (
          <FundRow key={pin.row.code} row={pin.row} onPress={onPress} testID="pinned-row" />
        ) : (
          <UnlistedRow key={pin.row.code} row={pin.row} onPress={onPress} />
        ),
      )}
      <Text
        style={[styles.header, styles.allFunds, { color: colors.text }]}
        accessibilityRole="header"
        testID="all-funds-header">
        {ALL_FUNDS_HEADER}
      </Text>
    </View>
  );
}

/** A pinned code the current file does not list; it opens the "no longer listed" screen, which can unpin it. */
function UnlistedRow({ row, onPress }: { row: UnlistedPinRow; onPress: (code: string) => void }) {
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
      testID="pinned-row">
      <Text style={[styles.code, { color: colors.text }]} testID="fund-code">
        {row.code}
      </Text>
      <Text style={[styles.secondary, { color: colors.text }]} testID="pinned-not-listed">
        {row.status}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  header: { fontSize: 13, fontWeight: '600', opacity: 0.6, paddingHorizontal: 20, paddingTop: 8, paddingBottom: 4 },
  allFunds: { paddingTop: 16 },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  code: { fontSize: 17, fontWeight: '600' },
  secondary: { fontSize: 13, opacity: 0.6 },
});
