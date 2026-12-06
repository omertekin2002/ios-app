import { useTheme } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

type Props<T extends string> = {
  /** The segments, in order. */
  options: readonly T[];
  selected: T;
  onSelect: (option: T) => void;
  /** What each segment says. */
  labels: Readonly<Record<T, string>>;
  /** What VoiceOver calls each segment. */
  accessibilityLabels: Readonly<Record<T, string>>;
  /** What VoiceOver calls the whole control, e.g. "Chart". */
  accessibilityLabel: string;
  /** Prefix of the test IDs (`<prefix>-switcher`, `<prefix>-tab-<option>`). */
  testIDPrefix: string;
};

/**
 * A row of segments, one selected: the Yield/Price switches (`CurveSwitcher`) and a contract alert's
 * Above/Below. VoiceOver reads it as a tab list, each segment as a tab with its selected state.
 */
export function SegmentedControl<T extends string>({
  options,
  selected,
  onSelect,
  labels,
  accessibilityLabels,
  accessibilityLabel,
  testIDPrefix,
}: Props<T>) {
  const { colors } = useTheme();
  return (
    <View
      style={[styles.track, { backgroundColor: colors.border }]}
      accessibilityRole="tablist"
      accessibilityLabel={accessibilityLabel}
      testID={`${testIDPrefix}-switcher`}>
      {options.map((option) => {
        const isSelected = option === selected;
        return (
          <Pressable
            key={option}
            onPress={() => {
              if (!isSelected) onSelect(option);
            }}
            accessibilityRole="tab"
            accessibilityLabel={accessibilityLabels[option]}
            accessibilityState={{ selected: isSelected }}
            // react-native-web reads aria-* rather than accessibilityState; native reads both the same way.
            aria-selected={isSelected}
            style={({ pressed }) => [
              styles.segment,
              isSelected && { backgroundColor: colors.primary },
              pressed && !isSelected && styles.pressed,
            ]}
            testID={`${testIDPrefix}-tab-${option}`}>
            <Text style={[styles.label, { color: isSelected ? '#FFFFFF' : colors.text }]}>{labels[option]}</Text>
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
