import { useTheme } from '../nav';
import { memo, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useTextScale } from '../hooks/useTextScale.ts';
// From `contract-pins.ts`, which the board loads anyway, rather than `pins.ts` and the funds modules.
import { PINNED_HEADER } from '../lib/contract-pins.ts';
import { SectionHeader } from './SectionHeader.tsx';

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
 *
 * Not memoized: its callers pass a freshly mapped `children` array, and are memoized themselves.
 */
export function PinnedSection({ allHeader, allHeaderTestID, children }: SectionProps) {
  return (
    <View testID="pinned-section">
      <SectionHeader title={PINNED_HEADER} testID="pinned-header" />
      {children}
      <SectionHeader title={allHeader} spaced testID={allHeaderTestID} />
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
export const UnlistedPinRow = memo(function UnlistedPinRow({
  name,
  status,
  accessibilityLabel,
  accessibilityHint,
  nameTestID,
  onPress,
}: UnlistedProps) {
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
});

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
  stackedRow: { flexDirection: 'column', alignItems: 'flex-start', gap: 4 },
  name: { fontSize: 17, fontWeight: '600' },
  secondary: { fontSize: 13, opacity: 0.6 },
});
