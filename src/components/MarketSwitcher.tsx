import { useTheme } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { MarketTab } from '../lib/market-select.ts';

type Props = { tabs: MarketTab[]; onSelect: (key: string) => void };

/** One segment per market (USD/TRY, EUR/TRY, XAU/TRY); the selected one is the board's market. */
export function MarketSwitcher({ tabs, onSelect }: Props) {
  const { colors } = useTheme();
  return (
    <View
      style={[styles.track, { backgroundColor: colors.border }]}
      accessibilityRole="tablist"
      testID="market-switcher">
      {tabs.map((tab) => (
        <Pressable
          key={tab.key}
          onPress={() => {
            if (!tab.selected) onSelect(tab.key);
          }}
          accessibilityRole="tab"
          accessibilityLabel={tab.pair}
          accessibilityState={{ selected: tab.selected }}
          // react-native-web reads aria-* rather than accessibilityState; native reads both the same way.
          aria-selected={tab.selected}
          style={({ pressed }) => [
            styles.segment,
            tab.selected && { backgroundColor: colors.primary },
            pressed && !tab.selected && styles.pressed,
          ]}
          testID={`market-tab-${tab.key}`}>
          <Text style={[styles.label, { color: tab.selected ? '#FFFFFF' : colors.text }]}>{tab.pair}</Text>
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
    paddingHorizontal: 8,
    borderRadius: 7,
  },
  label: { fontSize: 14, fontWeight: '600' },
  pressed: { opacity: 0.6 },
});
