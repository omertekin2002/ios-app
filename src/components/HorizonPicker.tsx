import { useTheme } from '../nav';
import { memo, useCallback } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useTextScale } from '../hooks/useTextScale.ts';
import type { HorizonTab, ReturnHorizon } from '../lib/funds.ts';

type Props = { tabs: HorizonTab[]; onSelect: (key: ReturnHorizon) => void };

/**
 * One segment per published return horizon (1 mo … 5 yr); the selected one sorts the fund list. At
 * the accessibility text sizes the segments wrap, three to a line, so each label stays large.
 *
 * The Funds tab builds `tabs` afresh on every render (each letter typed into its search), so each
 * segment is its own memoized component: only a segment whose state changed re-renders.
 */
export const HorizonPicker = memo(function HorizonPicker({ tabs, onSelect }: Props) {
  const { colors } = useTheme();
  const { stacked } = useTextScale();
  return (
    <View
      style={[styles.track, stacked && styles.wrappedTrack, { backgroundColor: colors.border }]}
      accessibilityRole="tablist"
      accessibilityLabel="Return period"
      testID="horizon-picker">
      {tabs.map((tab) => (
        <HorizonSegment
          key={tab.key}
          horizon={tab.key}
          label={tab.label}
          accessibilityLabel={tab.accessibilityLabel}
          selected={tab.selected}
          stacked={stacked}
          onSelect={onSelect}
        />
      ))}
    </View>
  );
});

type SegmentProps = {
  horizon: ReturnHorizon;
  label: string;
  accessibilityLabel: string;
  selected: boolean;
  stacked: boolean;
  onSelect: (key: ReturnHorizon) => void;
};

/** One horizon's segment; it re-renders only when its own state changes. */
const HorizonSegment = memo(function HorizonSegment({
  horizon,
  label,
  accessibilityLabel,
  selected,
  stacked,
  onSelect,
}: SegmentProps) {
  const { colors } = useTheme();
  const press = useCallback(() => {
    if (!selected) onSelect(horizon);
  }, [selected, onSelect, horizon]);
  return (
    <Pressable
      onPress={press}
      accessibilityRole="tab"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected }}
      // react-native-web reads aria-* rather than accessibilityState; native reads both the same way.
      aria-selected={selected}
      style={({ pressed }) => [
        styles.segment,
        stacked && styles.wrappedSegment,
        selected && { backgroundColor: colors.primary },
        pressed && !selected && styles.pressed,
      ]}
      testID={`horizon-tab-${horizon}`}>
      <Text
        style={[styles.label, { color: selected ? '#FFFFFF' : colors.text }]}
        numberOfLines={1}
        adjustsFontSizeToFit>
        {label}
      </Text>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  track: {
    flexDirection: 'row',
    marginHorizontal: 20,
    marginTop: 8,
    padding: 2,
    borderRadius: 9,
    gap: 2,
  },
  wrappedTrack: { flexWrap: 'wrap' },
  segment: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 32,
    paddingHorizontal: 2,
    borderRadius: 7,
  },
  // Three to a line (7 segments: 3, 3 and 1, which grows to the full width).
  wrappedSegment: { flexBasis: '30%', paddingHorizontal: 6, paddingVertical: 4 },
  label: { fontSize: 13, fontWeight: '600' },
  pressed: { opacity: 0.6 },
});
