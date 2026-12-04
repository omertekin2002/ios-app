import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useColorScheme } from 'react-native';

import { FundsProvider } from '../hooks/useFunds.tsx';
import { MarketProvider } from '../hooks/useMarket.tsx';

export default function RootLayout() {
  const scheme = useColorScheme();
  return (
    <ThemeProvider value={scheme === 'dark' ? DarkTheme : DefaultTheme}>
      {/* One market snapshot, refresh and clock for every screen. */}
      <MarketProvider>
        {/* One funds snapshot and refresh for the Funds tab and fund details, loaded on first use. */}
        <FundsProvider>
          <Stack>
            {/* The Futures and Funds tabs; each tab draws its own header. */}
            <Stack.Screen name="(tabs)" options={{ headerShown: false, title: 'Vade' }} />
            <Stack.Screen
              name="contract/[market]/[symbol]"
              options={{ title: 'Contract', headerLargeTitle: false, headerBackTitle: 'Board' }}
            />
            <Stack.Screen
              name="fund/[code]"
              options={{ title: 'Fund', headerLargeTitle: false, headerBackTitle: 'Funds' }}
            />
          </Stack>
        </FundsProvider>
      </MarketProvider>
      <StatusBar style="auto" />
    </ThemeProvider>
  );
}
