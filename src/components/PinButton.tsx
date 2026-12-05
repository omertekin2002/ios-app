import { useTheme } from 'expo-router';
import { Pressable, StyleSheet, Text } from 'react-native';

import { pinButtonOf } from '../lib/pins.ts';
import { MAX_HEADER_ICON_SCALE } from '../lib/text-scale.ts';

type Props = {
  /** What the button names, e.g. a fund code (`AAL`) or a contract symbol (`USDTRYZ2026`). */
  name: string;
  pinned: boolean;
  onToggle: () => void;
  /** `fund-pin` on the fund detail screen, `contract-pin` on the contract's. */
  testID: string;
};

/**
 * A detail screen's header star: pins the fund or contract to its tab, or unpins it. It grows with
 * the text size only as far as the navigation bar has room.
 */
export function PinButton({ name, pinned, onToggle, testID }: Props) {
  const { colors } = useTheme();
  const button = pinButtonOf(name, pinned);
  return (
    <Pressable
      onPress={onToggle}
      accessibilityRole="button"
      accessibilityLabel={button.accessibilityLabel}
      accessibilityState={{ selected: button.selected }}
      // react-native-web reads aria-* rather than accessibilityState; native reads both the same way.
      aria-selected={button.selected}
      hitSlop={10}
      style={({ pressed }) => [styles.button, pressed && styles.pressed]}
      testID={testID}>
      <Text style={[styles.icon, { color: colors.primary }]} maxFontSizeMultiplier={MAX_HEADER_ICON_SCALE}>
        {button.icon}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { paddingHorizontal: 8, paddingVertical: 2 },
  icon: { fontSize: 22, lineHeight: 26 },
  pressed: { opacity: 0.5 },
});
