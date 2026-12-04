import { useTheme } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import type { RiskOption, UmbrellaOption } from '../lib/funds.ts';

type ChipProps = {
  label: string;
  accessibilityLabel: string;
  selected: boolean;
  onPress: () => void;
  testID: string;
};

/** A compact pill that VoiceOver reads as a button with its selected state. */
function Chip({ label, accessibilityLabel, selected, onPress, testID }: ChipProps) {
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
      <Text style={[styles.label, { color: selected ? '#FFFFFF' : colors.text }]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

type Props = {
  umbrellas: UmbrellaOption[];
  /** The chosen umbrella as published, or `null` for every type. */
  umbrella: string | null;
  /** The "All types" chip's VoiceOver label, e.g. "All types, 1,078 funds". */
  allTypesLabel: string;
  risks: RiskOption[];
  onSelectUmbrella: (umbrella: string | null) => void;
  onToggleRisk: (risk: number) => void;
};

/**
 * The Funds tab's filters: one row of fund type (umbrella) chips, single choice and scrolling
 * sideways, and one row of risk class chips 1–7, any number selected.
 */
export function FundFilters({ umbrellas, umbrella, allTypesLabel, risks, onSelectUmbrella, onToggleRisk }: Props) {
  const { colors } = useTheme();
  return (
    <View style={styles.filters}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.row}
        accessibilityLabel="Fund type"
        testID="umbrella-filter">
        <Chip
          label="All types"
          accessibilityLabel={allTypesLabel}
          selected={umbrella === null}
          onPress={() => {
            if (umbrella !== null) onSelectUmbrella(null);
          }}
          testID="umbrella-chip-all"
        />
        {umbrellas.map((option) => (
          <Chip
            key={option.umbrella}
            label={option.label}
            accessibilityLabel={option.accessibilityLabel}
            selected={option.umbrella === umbrella}
            onPress={() => {
              if (option.umbrella !== umbrella) onSelectUmbrella(option.umbrella);
            }}
            testID="umbrella-chip"
          />
        ))}
      </ScrollView>
      <View style={styles.row} accessibilityLabel="Risk class" testID="risk-filter">
        <Text style={[styles.caption, { color: colors.text }]} aria-hidden>
          Risk
        </Text>
        {risks.map((option) => (
          <View key={option.risk} style={styles.riskCell}>
            <Chip
              label={option.label}
              accessibilityLabel={option.accessibilityLabel}
              selected={option.selected}
              onPress={() => onToggleRisk(option.risk)}
              testID={`risk-chip-${option.risk}`}
            />
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  filters: { marginTop: 8, gap: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 20 },
  riskCell: { flex: 1 },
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
  pressed: { opacity: 0.6 },
});
