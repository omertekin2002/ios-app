import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useColorScheme } from 'react-native';

import { MarketProvider } from '../hooks/useMarket.tsx';

export default function RootLayout() {
  const scheme = useColorScheme();
  return (
    <ThemeProvider value={scheme === 'dark' ? DarkTheme : DefaultTheme}>
      {/* One market snapshot, refresh and clock for every screen. */}
      <MarketProvider>
        <Stack>
          {/* The Futures and Funds tabs; each tab draws its own header. */}
          <Stack.Screen name="(tabs)" options={{ headerShown: false, title: 'Vade' }} />
          <Stack.Screen
            name="contract/[market]/[symbol]"
            options={{ title: 'Contract', headerLargeTitle: false, headerBackTitle: 'Board' }}
          />
        </Stack>
      </MarketProvider>
      <StatusBar style="auto" />
    </ThemeProvider>
  );
}
