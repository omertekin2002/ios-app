import { useTheme } from 'expo-router';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

/** Shown while there is no data yet (no cache, first fetch running). */
export function MarketLoading({ label = 'Loading market data', testID = 'market-loading' }) {
  return (
    <View style={styles.centered} testID={testID}>
      <ActivityIndicator accessibilityLabel={label} />
    </View>
  );
}

type MessageProps = {
  message: string;
  /** The button under the message, e.g. "Try again". */
  action: string;
  onAction: () => void;
  testID: string;
  actionTestID: string;
};

/** A centred message with one button: the error screen and the detail screen's "no longer listed". */
export function MarketMessage({ message, action, onAction, testID, actionTestID }: MessageProps) {
  const { colors } = useTheme();
  return (
    <View style={styles.centered} testID={testID}>
      <Text style={[styles.message, { color: colors.text }]} accessibilityRole="alert">
        {message}
      </Text>
      <Pressable
        onPress={onAction}
        accessibilityRole="button"
        style={({ pressed }) => [styles.button, { backgroundColor: colors.primary }, pressed && styles.pressed]}
        testID={actionTestID}>
        <Text style={styles.buttonText}>{action}</Text>
      </Pressable>
    </View>
  );
}

/** The error screen, with a retry button. */
export function MarketError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <MarketMessage
      message={message}
      action="Try again"
      onAction={onRetry}
      testID="market-error"
      actionTestID="market-retry"
    />
  );
}

const styles = StyleSheet.create({
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 20 },
  message: { fontSize: 17, textAlign: 'center' },
  button: { borderRadius: 10, paddingHorizontal: 20, paddingVertical: 12 },
  buttonText: { color: '#FFFFFF', fontSize: 17, fontWeight: '600' },
  pressed: { opacity: 0.7 },
});
