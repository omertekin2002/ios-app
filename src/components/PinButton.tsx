import { useTheme } from 'expo-router';
import { Pressable, StyleSheet, Text } from 'react-native';

import { pinButtonOf } from '../lib/pins.ts';

type Props = { code: string; pinned: boolean; onToggle: (code: string) => void };

/** The fund detail screen's header star: pins the fund to the Funds tab, or unpins it. */
export function PinButton({ code, pinned, onToggle }: Props) {
  const { colors } = useTheme();
  const button = pinButtonOf(code, pinned);
  return (
    <Pressable
      onPress={() => onToggle(code)}
      accessibilityRole="button"
      accessibilityLabel={button.accessibilityLabel}
      accessibilityState={{ selected: button.selected }}
      // react-native-web reads aria-* rather than accessibilityState; native reads both the same way.
      aria-selected={button.selected}
      hitSlop={10}
      style={({ pressed }) => [styles.button, pressed && styles.pressed]}
      testID="fund-pin">
      <Text style={[styles.icon, { color: colors.primary }]}>{button.icon}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { paddingHorizontal: 8, paddingVertical: 2 },
  icon: { fontSize: 22, lineHeight: 26 },
  pressed: { opacity: 0.5 },
});
