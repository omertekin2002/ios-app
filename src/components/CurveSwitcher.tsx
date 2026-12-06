import { useTheme } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { CURVE_KINDS, type CurveKind } from '../data/market/curve-preference.ts';

const LABELS: Record<CurveKind, string> = { yield: 'Yield', price: 'Price' };
const BOARD_ACCESSIBILITY_LABELS: Readonly<Record<CurveKind, string>> = { yield: 'Yield curve', price: 'Price curve' };

type Props = {
  curve: CurveKind;
  onSelect: (curve: CurveKind) => void;
  /** What VoiceOver calls each segment; the board's "Yield curve" and "Price curve" by default. */
  accessibilityLabels?: Readonly<Record<CurveKind, string>>;
  /** Prefix of the test IDs (`<prefix>-switcher`, `<prefix>-tab-yield`, `<prefix>-tab-price`); `curve` on the board. */
  testIDPrefix?: string;
};

/**
 * Two segments, Yield and Price: above the board's chart (the implied annual yield curve or the
 * futures price curve), and under a contract's "History" heading (its archived yield or price).
 */
export function CurveSwitcher({
  curve,
  onSelect,
  accessibilityLabels = BOARD_ACCESSIBILITY_LABELS,
  testIDPrefix = 'curve',
}: Props) {
  const { colors } = useTheme();
  return (
    <View
      style={[styles.track, { backgroundColor: colors.border }]}
      accessibilityRole="tablist"
      accessibilityLabel="Chart"
      testID={`${testIDPrefix}-switcher`}>
      {CURVE_KINDS.map((kind) => {
        const selected = kind === curve;
        return (
          <Pressable
            key={kind}
            onPress={() => {
              if (!selected) onSelect(kind);
            }}
            accessibilityRole="tab"
            accessibilityLabel={accessibilityLabels[kind]}
            accessibilityState={{ selected }}
            // react-native-web reads aria-* rather than accessibilityState; native reads both the same way.
            aria-selected={selected}
            style={({ pressed }) => [
              styles.segment,
              selected && { backgroundColor: colors.primary },
              pressed && !selected && styles.pressed,
            ]}
            testID={`${testIDPrefix}-tab-${kind}`}>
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
