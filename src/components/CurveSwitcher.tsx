import { useTheme } from '../nav';
import { memo, useCallback } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { CURVE_KINDS, type CurveKind } from '../data/market/curve-preference.ts';

const LABELS: Record<CurveKind, string> = { yield: 'Yield', price: 'Price' };
const ACCESSIBILITY_LABELS: Record<CurveKind, string> = { yield: 'Yield curve', price: 'Price curve' };

type Props = { curve: CurveKind; onSelect: (curve: CurveKind) => void };

/** Two segments above the board's chart: the implied annual yield curve or the futures price curve. */
export const CurveSwitcher = memo(function CurveSwitcher({ curve, onSelect }: Props) {
  const { colors } = useTheme();
  return (
    <View
      style={[styles.track, { backgroundColor: colors.border }]}
      accessibilityRole="tablist"
      accessibilityLabel="Chart"
      testID="curve-switcher">
      {CURVE_KINDS.map((kind) => (
        <CurveSegment key={kind} kind={kind} selected={kind === curve} onSelect={onSelect} />
      ))}
    </View>
  );
});

type SegmentProps = { kind: CurveKind; selected: boolean; onSelect: (curve: CurveKind) => void };

/** One curve's segment; it re-renders only when its own state changes. */
const CurveSegment = memo(function CurveSegment({ kind, selected, onSelect }: SegmentProps) {
  const { colors } = useTheme();
  const press = useCallback(() => {
    if (!selected) onSelect(kind);
  }, [selected, onSelect, kind]);
  return (
    <Pressable
      onPress={press}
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
});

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
