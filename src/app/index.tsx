import { useTheme } from 'expo-router';
import { ScrollView, StyleSheet, Text } from 'react-native';

export default function HomeScreen() {
  const { colors } = useTheme();
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.content}>
      <Text style={[styles.body, { color: colors.text }]}>
        The TRY futures board is coming soon.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 20 },
  body: { fontSize: 17 },
});
