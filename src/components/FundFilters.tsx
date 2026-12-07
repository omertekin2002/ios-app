import { useTheme } from '../nav';
import { memo, useCallback } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useTextScale } from '../hooks/useTextScale.ts';
import type { RiskOption, UmbrellaOption } from '../lib/funds.ts';
import { MAX_SCROLLING_CHIP_SCALE } from '../lib/text-scale.ts';

type ChipProps = {
  label: string;
  accessibilityLabel: string;
  selected: boolean;
  onPress: () => void;
  testID: string;
  /** Caps how much the label grows with the text size; unset, it grows freely. */
  maxFontSizeMultiplier?: number;
};

/** A compact pill that VoiceOver reads as a button with its selected state. */
function Chip({ label, accessibilityLabel, selected, onPress, testID, maxFontSizeMultiplier }: ChipProps) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected }}
      // react-native-web reads aria-* rather than accessibilityState; native reads both the same way.
      aria-selected={selected}
      style={({ pressed }) => [
        styles.chip,
        { borderColor: selected ? colors.primary : colors.border },
        selected && { backgroundColor: colors.primary },
        pressed && styles.pressed,
      ]}
      testID={testID}>
      <Text
        style={[styles.label, { color: selected ? '#FFFFFF' : colors.text }]}
        numberOfLines={1}
        maxFontSizeMultiplier={maxFontSizeMultiplier}>
        {label}
      </Text>
    </Pressable>
  );
}

type UmbrellaChipProps = {
  /** The umbrella as published, or `null` for "All types". */
  umbrella: string | null;
  label: string;
  accessibilityLabel: string;
  selected: boolean;
  onSelect: (umbrella: string | null) => void;
  testID: string;
};

/** One fund type chip (or "All types"); it re-renders only when its own state changes. */
const UmbrellaChip = memo(function UmbrellaChip({
  umbrella,
  label,
  accessibilityLabel,
  selected,
  onSelect,
  testID,
}: UmbrellaChipProps) {
  const press = useCallback(() => {
    if (!selected) onSelect(umbrella);
  }, [selected, onSelect, umbrella]);
  return (
    <Chip
      label={label}
      accessibilityLabel={accessibilityLabel}
      selected={selected}
      onPress={press}
      testID={testID}
      maxFontSizeMultiplier={MAX_SCROLLING_CHIP_SCALE}
    />
  );
});

type RiskChipProps = {
  risk: number;
  label: string;
  accessibilityLabel: string;
  selected: boolean;
  /** At the accessibility sizes the chips wrap, four to a line. */
  stacked: boolean;
  onToggle: (risk: number) => void;
};

/** One risk class chip in its cell; it re-renders only when its own state changes. */
const RiskChip = memo(function RiskChip({ risk, label, accessibilityLabel, selected, stacked, onToggle }: RiskChipProps) {
  const press = useCallback(() => onToggle(risk), [onToggle, risk]);
  return (
    <View style={[styles.riskCell, stacked && styles.wrappedRiskCell]}>
      <Chip
        label={label}
        accessibilityLabel={accessibilityLabel}
        selected={selected}
        onPress={press}
        testID={`risk-chip-${risk}`}
      />
    </View>
  );
});

type Props = {
  umbrellas: UmbrellaOption[];
  /** The chosen umbrella as published, or `null` for every type. */
  umbrella: string | null;
  /** The "All types" chip's VoiceOver label, e.g. "Fund type: All types, 1,078 funds". */
  allTypesLabel: string;
  risks: RiskOption[];
  onSelectUmbrella: (umbrella: string | null) => void;
  onToggleRisk: (risk: number) => void;
};

/**
 * The Funds tab's filters: one row of fund type (umbrella) chips, single choice and scrolling
 * sideways, and one row of risk class chips 1–7, any number selected.
 *
 * Each chip's VoiceOver label names its group ("Fund type: …", "Risk class 3"): iOS doesn't speak a
 * label set on the plain row that holds them, and the visible "Risk" caption is hidden from it.
 *
 * With the text size: the fund type chips grow up to twice their size, so a whole chip stays on
 * screen in the sideways row; at the accessibility sizes the risk chips wrap onto a second line
 * under their caption, so each digit stays large.
 *
 * The Funds tab builds `risks` afresh on every render (each letter typed into its search), so each
 * chip is its own memoized component: tapping one re-renders only the chips whose state changed.
 */
export const FundFilters = memo(function FundFilters({
  umbrellas,
  umbrella,
  allTypesLabel,
  risks,
  onSelectUmbrella,
  onToggleRisk,
}: Props) {
  const { colors } = useTheme();
  const { stacked } = useTextScale();
  return (
    <View style={styles.filters}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.row}
        testID="umbrella-filter">
        <UmbrellaChip
          umbrella={null}
          label="All types"
          accessibilityLabel={allTypesLabel}
          selected={umbrella === null}
          onSelect={onSelectUmbrella}
          testID="umbrella-chip-all"
        />
        {umbrellas.map((option) => (
          <UmbrellaChip
            key={option.umbrella}
            umbrella={option.umbrella}
            label={option.label}
            accessibilityLabel={option.accessibilityLabel}
            selected={option.umbrella === umbrella}
            onSelect={onSelectUmbrella}
            testID="umbrella-chip"
          />
        ))}
      </ScrollView>
      <View style={[styles.row, stacked && styles.wrap]} testID="risk-filter">
        <Text style={[styles.caption, stacked && styles.captionLine, { color: colors.text }]} aria-hidden>
          Risk
        </Text>
        {risks.map((option) => (
          <RiskChip
            key={option.risk}
            risk={option.risk}
            label={option.label}
            accessibilityLabel={option.accessibilityLabel}
            selected={option.selected}
            stacked={stacked}
            onToggle={onToggleRisk}
          />
        ))}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  filters: { marginTop: 8, gap: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 20 },
  wrap: { flexWrap: 'wrap' },
  riskCell: { flex: 1 },
  // Four to a line at the accessibility sizes (7 chips: 4 and 3).
  wrappedRiskCell: { flexBasis: '22%' },
  chip: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 28,
    paddingHorizontal: 10,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  label: { fontSize: 13, fontWeight: '600' },
  caption: { fontSize: 13, opacity: 0.6, marginRight: 2 },
  captionLine: { width: '100%' },
  pressed: { opacity: 0.6 },
});
