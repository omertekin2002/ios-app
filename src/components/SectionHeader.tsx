import { useTheme } from '../nav';
import { memo } from 'react';
import { StyleSheet, Text } from 'react-native';

type Props = {
  title: string;
  /** More room above, for a heading that follows rows rather than the screen's controls. */
  spaced?: boolean;
  testID?: string;
};

/**
 * A section heading above a list or a group of detail rows: small, semibold and dimmed, and a
 * heading for VoiceOver's rotor (`role="heading"` on the web). It wraps at large text sizes rather
 * than being cut. Shared by the Pinned sections, the tabs' list headings and the detail screens.
 */
export const SectionHeader = memo(function SectionHeader({ title, spaced = false, testID }: Props) {
  const { colors } = useTheme();
  return (
    <Text style={[styles.header, spaced && styles.spaced, { color: colors.text }]} accessibilityRole="header" testID={testID}>
      {title}
    </Text>
  );
});

const styles = StyleSheet.create({
  header: { fontSize: 13, fontWeight: '600', opacity: 0.6, paddingHorizontal: 20, paddingTop: 8, paddingBottom: 4 },
  spaced: { paddingTop: 16 },
});
