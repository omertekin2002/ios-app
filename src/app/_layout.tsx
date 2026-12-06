import { getLocales } from 'expo-localization';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useColorScheme } from 'react-native';

import { AlertsProvider } from '../hooks/useAlerts.tsx';
import { ContractHistoryProvider } from '../hooks/useContractHistory.tsx';
import { FundsProvider } from '../hooks/useFunds.tsx';
import { MarketProvider } from '../hooks/useMarket.tsx';
import { ContractPinsProvider, PinsProvider } from '../hooks/usePins.tsx';
import { separatorsFromLocales, setNumberSeparators } from '../lib/separators.ts';

// Every number on screen uses the device's decimal and grouping separators (on iOS, the region
// settings), read once before the first screen renders; `.` and `,` when they can't be read.
try {
  setNumberSeparators(separatorsFromLocales(getLocales()));
} catch {
  // Keep the default separators.
}

export default function RootLayout() {
  const scheme = useColorScheme();
  return (
    <ThemeProvider value={scheme === 'dark' ? DarkTheme : DefaultTheme}>
      {/* One market snapshot, refresh and clock for every screen. */}
      <MarketProvider>
        {/* One funds snapshot and refresh for the Funds tab and fund details, loaded on first use. */}
        <FundsProvider>
          {/* The pinned funds, shared by the Funds tab and fund details; reading them downloads nothing. */}
          <PinsProvider>
            {/* The pinned contracts, shared by the board and contract details; reading them downloads nothing. */}
            <ContractPinsProvider>
              {/* The contract and spot alerts, checked against every snapshot MarketProvider delivers; they fetch nothing. */}
              <AlertsProvider>
                {/* Each market's history archive, loaded when one of its contracts first opens (never by the board). */}
                <ContractHistoryProvider>
                  <Stack>
                    {/* The Futures and Funds tabs; each tab draws its own header. */}
                    <Stack.Screen name="(tabs)" options={{ headerShown: false, title: 'Vade' }} />
                    {/*
                      Back by swiping from the left edge only, here and on a fund: on iOS 26 a sideways
                      drag anywhere would also go back, and a drag along the yield history chart reads it
                      instead.
                    */}
                    <Stack.Screen
                      name="contract/[market]/[symbol]"
                      options={{
                        title: 'Contract',
                        headerLargeTitle: false,
                        headerBackTitle: 'Board',
                        fullScreenGestureEnabled: false,
                      }}
                    />
                    {/*
                      Back by swiping from the left edge only: on iOS 26 a sideways drag anywhere would
                      also go back, and a drag along the price chart reads it instead.
                    */}
                    {/* A market's spot price and its spot alert, opened from the board. */}
                    <Stack.Screen
                      name="spot/[market]"
                      options={{ title: 'Spot', headerLargeTitle: false, headerBackTitle: 'Board' }}
                    />
                    <Stack.Screen
                      name="fund/[code]"
                      options={{
                        title: 'Fund',
                        headerLargeTitle: false,
                        headerBackTitle: 'Funds',
                        fullScreenGestureEnabled: false,
                      }}
                    />
                  </Stack>
                </ContractHistoryProvider>
              </AlertsProvider>
            </ContractPinsProvider>
          </PinsProvider>
        </FundsProvider>
      </MarketProvider>
      <StatusBar style="auto" />
    </ThemeProvider>
  );
}
