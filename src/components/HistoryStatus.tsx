import { useTheme } from '../nav';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { HISTORY_LOADING, HISTORY_UNAVAILABLE } from '../lib/contract-history.ts';

/** A "History" section's spinner while its market's archive loads (inside the section only). */
export function HistoryLoading() {
  return (
    <View style={styles.state} testID="history-loading">
      <ActivityIndicator accessibilityLabel={HISTORY_LOADING} />
    </View>
  );
}

/** "History unavailable." with "Try again", when the archive failed to load and no copy is saved. */
export function HistoryUnavailable({ onRetry }: { onRetry: () => void }) {
  const { colors } = useTheme();
  return (
    <View style={styles.state} testID="history-unavailable">
      <Text style={[styles.message, { color: colors.text }]}>{HISTORY_UNAVAILABLE}</Text>
      <Pressable
        onPress={onRetry}
        accessibilityRole="button"
        style={({ pressed }) => [styles.retry, pressed && styles.pressed]}
        testID="history-retry">
        <Text style={[styles.retryText, { color: colors.primary }]}>Try again</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  state: { paddingHorizontal: 20, paddingVertical: 12, alignItems: 'flex-start', gap: 8 },
  message: { fontSize: 15, opacity: 0.7, paddingVertical: 4 },
  retry: { paddingVertical: 4 },
  retryText: { fontSize: 15, fontWeight: '600' },
  pressed: { opacity: 0.6 },
});
