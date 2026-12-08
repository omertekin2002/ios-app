import { useTheme } from '../nav';
import { memo, useCallback } from 'react';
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

type SegmentProps<T extends string> = {
  option: T;
  selected: boolean;
  onSelect: (option: T) => void;
  label: string;
  accessibilityLabel: string;
  testID: string;
};

/** One segment; it re-renders only when its own state changes. */
function SegmentInner<T extends string>({
  option,
  selected,
  onSelect,
  label,
  accessibilityLabel,
  testID,
}: SegmentProps<T>) {
  const { colors } = useTheme();
  const press = useCallback(() => {
    if (!selected) onSelect(option);
  }, [selected, onSelect, option]);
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
        selected && { backgroundColor: colors.primary },
        pressed && !selected && styles.pressed,
      ]}
      testID={testID}>
      <Text style={[styles.label, { color: selected ? '#FFFFFF' : colors.text }]}>{label}</Text>
    </Pressable>
  );
}

const Segment = memo(SegmentInner) as typeof SegmentInner;

/**
 * A row of segments, one selected: the Yield/Price switches (`CurveSwitcher`) and a contract or spot
 * alert's Above/Below. VoiceOver reads it as a tab list, each segment as a tab with its selected state.
 */
function SegmentedControlInner<T extends string>({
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
      {options.map((option) => (
        <Segment
          key={option}
          option={option}
          selected={option === selected}
          onSelect={onSelect}
          label={labels[option]}
          accessibilityLabel={accessibilityLabels[option]}
          testID={`${testIDPrefix}-tab-${option}`}
        />
      ))}
    </View>
  );
}

export const SegmentedControl = memo(SegmentedControlInner) as typeof SegmentedControlInner;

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
