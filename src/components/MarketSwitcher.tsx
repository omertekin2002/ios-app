import { useTheme } from '../nav';
import { memo, useCallback } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useTextScale } from '../hooks/useTextScale.ts';
import type { MarketTab } from '../lib/market-select.ts';

type Props = { tabs: MarketTab[]; onSelect: (key: string) => void };

/**
 * One segment per market (USD/TRY, EUR/TRY, XAU/TRY); the selected one is the board's market. At
 * the accessibility text sizes the segments stack, one per line, so each pair fits.
 */
export const MarketSwitcher = memo(function MarketSwitcher({ tabs, onSelect }: Props) {
  const { colors } = useTheme();
  const { stacked } = useTextScale();
  return (
    <View
      style={[styles.track, stacked && styles.stackedTrack, { backgroundColor: colors.border }]}
      accessibilityRole="tablist"
      testID="market-switcher">
      {tabs.map((tab) => (
        <MarketSegment
          key={tab.key}
          marketKey={tab.key}
          pair={tab.pair}
          selected={tab.selected}
          stacked={stacked}
          onSelect={onSelect}
        />
      ))}
    </View>
  );
});

type SegmentProps = {
  marketKey: string;
  pair: string;
  selected: boolean;
  stacked: boolean;
  onSelect: (key: string) => void;
};

/** One market's segment; it re-renders only when its own state changes. */
const MarketSegment = memo(function MarketSegment({ marketKey, pair, selected, stacked, onSelect }: SegmentProps) {
  const { colors } = useTheme();
  const press = useCallback(() => {
    if (!selected) onSelect(marketKey);
  }, [selected, onSelect, marketKey]);
  return (
    <Pressable
      onPress={press}
      accessibilityRole="tab"
      accessibilityLabel={pair}
      accessibilityState={{ selected }}
      // react-native-web reads aria-* rather than accessibilityState; native reads both the same way.
      aria-selected={selected}
      style={({ pressed }) => [
        styles.segment,
        stacked && styles.stackedSegment,
        selected && { backgroundColor: colors.primary },
        pressed && !selected && styles.pressed,
      ]}
      testID={`market-tab-${marketKey}`}>
      <Text style={[styles.label, { color: selected ? '#FFFFFF' : colors.text }]}>{pair}</Text>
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
  stackedTrack: { flexDirection: 'column' },
  segment: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 32,
    paddingHorizontal: 8,
    borderRadius: 7,
  },
  stackedSegment: { flex: 0, paddingVertical: 4 },
  label: { fontSize: 14, fontWeight: '600' },
  pressed: { opacity: 0.6 },
});
