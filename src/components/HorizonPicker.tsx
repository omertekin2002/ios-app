import { useTheme } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { HorizonTab, ReturnHorizon } from '../lib/funds.ts';

type Props = { tabs: HorizonTab[]; onSelect: (key: ReturnHorizon) => void };

/** One segment per published return horizon (1 mo … 5 yr); the selected one sorts the fund list. */
export function HorizonPicker({ tabs, onSelect }: Props) {
  const { colors } = useTheme();
  return (
    <View
      style={[styles.track, { backgroundColor: colors.border }]}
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
  segment: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 32,
    paddingHorizontal: 2,
    borderRadius: 7,
  },
  label: { fontSize: 13, fontWeight: '600' },
  pressed: { opacity: 0.6 },
});
