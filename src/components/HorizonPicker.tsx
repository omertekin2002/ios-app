import { useTheme } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useTextScale } from '../hooks/useTextScale.ts';
import type { HorizonTab, ReturnHorizon } from '../lib/funds.ts';

type Props = { tabs: HorizonTab[]; onSelect: (key: ReturnHorizon) => void };

/**
 * One segment per published return horizon (1 mo … 5 yr); the selected one sorts the fund list. At
 * the accessibility text sizes the segments wrap, three to a line, so each label stays large.
 */
export function HorizonPicker({ tabs, onSelect }: Props) {
  const { colors } = useTheme();
  const { stacked } = useTextScale();
  return (
    <View
      style={[styles.track, stacked && styles.wrappedTrack, { backgroundColor: colors.border }]}
      accessibilityRole="tablist"
      accessibilityLabel="Return period"
      testID="horizon-picker">
      {tabs.map((tab) => (
        <Pressable
          key={tab.key}
          onPress={() => {
            if (!tab.selected) onSelect(tab.key);
          }}
          accessibilityRole="tab"
          accessibilityLabel={tab.accessibilityLabel}
          accessibilityState={{ selected: tab.selected }}
          // react-native-web reads aria-* rather than accessibilityState; native reads both the same way.
          aria-selected={tab.selected}
          style={({ pressed }) => [
            styles.segment,
            stacked && styles.wrappedSegment,
            tab.selected && { backgroundColor: colors.primary },
            pressed && !tab.selected && styles.pressed,
          ]}
          testID={`horizon-tab-${tab.key}`}>
          <Text
            style={[styles.label, { color: tab.selected ? '#FFFFFF' : colors.text }]}
            numberOfLines={1}
            adjustsFontSizeToFit>
            {tab.label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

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
