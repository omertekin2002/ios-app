import { useTheme } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useTextScale } from '../hooks/useTextScale.ts';
import { PINNED_HEADER } from '../lib/pins.ts';

type SectionProps = {
  /** The header above the full list below, e.g. "All funds". */
  allHeader: string;
  /** e.g. `all-funds-header`. */
  allHeaderTestID: string;
  /** The pinned rows. */
  children: ReactNode;
};

/**
 * A tab's Pinned section, shown above its full list: a "Pinned" header, the pinned rows, and a
 * header for the full list below. Shared by the Funds tab and the futures board.
 */
export function PinnedSection({ allHeader, allHeaderTestID, children }: SectionProps) {
  const { colors } = useTheme();
  return (
    <View testID="pinned-section">
      <Text
        style={[styles.header, { color: colors.text }]}
        accessibilityRole="header"
        testID="pinned-header">
        {PINNED_HEADER}
      </Text>
      {children}
      <Text
        style={[styles.header, styles.all, { color: colors.text }]}
        accessibilityRole="header"
        testID={allHeaderTestID}>
        {allHeader}
      </Text>
    </View>
  );
}

type UnlistedProps = {
  /** The pinned fund code or contract symbol. */
  name: string;
  /** "No longer listed". */
  status: string;
  accessibilityLabel: string;
  /** e.g. "Shows fund details". */
  accessibilityHint: string;
  /** The test id of the name, matching the listed rows' (`fund-code`, `contract-label`). */
  nameTestID: string;
  onPress: () => void;
};

/**
 * A pin the current file does not list; it opens the "no longer listed" screen, whose star can
 * unpin it. At the accessibility text sizes the status goes under the name.
 */
export function UnlistedPinRow({ name, status, accessibilityLabel, accessibilityHint, nameTestID, onPress }: UnlistedProps) {
  const { colors } = useTheme();
  const { stacked } = useTextScale();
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
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      testID="pinned-row">
      <Text style={[styles.name, { color: colors.text }]} testID={nameTestID}>
        {name}
      </Text>
      <Text style={[styles.secondary, { color: colors.text }]} testID="pinned-not-listed">
        {status}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  header: { fontSize: 13, fontWeight: '600', opacity: 0.6, paddingHorizontal: 20, paddingTop: 8, paddingBottom: 4 },
  all: { paddingTop: 16 },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  stackedRow: { flexDirection: 'column', alignItems: 'flex-start', gap: 4 },
  name: { fontSize: 17, fontWeight: '600' },
  secondary: { fontSize: 13, opacity: 0.6 },
});
