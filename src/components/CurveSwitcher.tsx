import { useTheme } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { CURVE_KINDS, type CurveKind } from '../data/market/curve-preference.ts';

const LABELS: Record<CurveKind, string> = { yield: 'Yield', price: 'Price' };
const ACCESSIBILITY_LABELS: Record<CurveKind, string> = { yield: 'Yield curve', price: 'Price curve' };

type Props = { curve: CurveKind; onSelect: (curve: CurveKind) => void };

/** Two segments above the board's chart: the implied annual yield curve or the futures price curve. */
export function CurveSwitcher({ curve, onSelect }: Props) {
  const { colors } = useTheme();
  return (
    <View
      style={[styles.track, { backgroundColor: colors.border }]}
      accessibilityRole="tablist"
      accessibilityLabel="Chart"
      testID="curve-switcher">
      {CURVE_KINDS.map((kind) => {
        const selected = kind === curve;
        return (
          <Pressable
            key={kind}
            onPress={() => {
              if (!selected) onSelect(kind);
            }}
            accessibilityRole="tab"
            accessibilityLabel={ACCESSIBILITY_LABELS[kind]}
            accessibilityState={{ selected }}
            // react-native-web reads aria-* rather than accessibilityState; native reads both the same way.
            aria-selected={selected}
            style={({ pressed }) => [
              styles.segment,
              selected && { backgroundColor: colors.primary },
              pressed && !selected && styles.pressed,
            ]}
            testID={`curve-tab-${kind}`}>
            <Text style={[styles.label, { color: selected ? '#FFFFFF' : colors.text }]}>{LABELS[kind]}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    flexDirection: 'row',
    alignSelf: 'flex-start',
    marginHorizontal: 20,
    marginBottom: 8,
    padding: 2,
    borderRadius: 9,
    gap: 2,
  },
  segment: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 28,
    minWidth: 64,
    paddingHorizontal: 12,
    borderRadius: 7,
  },
  label: { fontSize: 13, fontWeight: '600' },
  pressed: { opacity: 0.6 },
});
