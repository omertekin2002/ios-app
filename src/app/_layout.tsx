import { getLocales } from 'expo-localization';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider, useRouter } from '../nav';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { useColorScheme } from 'react-native';

import { vadeNotifications } from '../../modules/vade-native/src/index';

import { AlertsProvider } from '../hooks/useAlerts.tsx';
import { ContractHistoryProvider } from '../hooks/useContractHistory.tsx';
import { FundsProvider } from '../hooks/useFunds.tsx';
import { MarketProvider } from '../hooks/useMarket.tsx';
import { ContractPinsProvider, PinsProvider } from '../hooks/usePins.tsx';
import { TextScaleProvider } from '../hooks/useTextScale.ts';
import { isAlertPath } from '../lib/alert-path.ts';
import { separatorsFromLocales, setNumberSeparators } from '../lib/separators.ts';

// Every number on screen uses the device's decimal and grouping separators (on iOS, the region
// settings), read once before the first screen renders; `.` and `,` when they can't be read.
try {
  setNumberSeparators(separatorsFromLocales(getLocales()));
} catch {
  // Keep the default separators.
}

// The screens' options, made once, so a re-render of the layout (a change of colour scheme) passes
// the native stack the same objects.

/** The Futures and Funds tabs; each tab draws its own header. */
const TABS_OPTIONS = { headerShown: false, title: 'Vade' } as const;

/**
 * Back by swiping from the left edge only, here, on a spot screen and on a fund: on iOS 26 a sideways
 * drag anywhere would also go back, and a drag along the history chart reads it instead.
 */
const CONTRACT_OPTIONS = {
  title: 'Contract',
  headerLargeTitle: false,
  headerBackTitle: 'Board',
  fullScreenGestureEnabled: false,
} as const;

/**
 * A market's spot price, its history chart and its spot alert, opened from the board. Back by swiping
 * from the left edge only, so a sideways drag along the history chart reads it.
 */
const SPOT_OPTIONS = {
  title: 'Spot',
  headerLargeTitle: false,
  headerBackTitle: 'Board',
  fullScreenGestureEnabled: false,
} as const;

/**
 * Back by swiping from the left edge only: on iOS 26 a sideways drag anywhere would also go back,
 * and a drag along the price chart reads it instead.
 */
const FUND_OPTIONS = {
  title: 'Fund',
  headerLargeTitle: false,
  headerBackTitle: 'Funds',
  fullScreenGestureEnabled: false,
} as const;

/**
 * Opens the alert's screen when one of its notifications is clicked (the browser's `Notification`
 * here; on iOS, `src/nav/index.native.tsx` does this). A path that isn't an alert's screen does
 * nothing beyond the window coming forward.
 */
function NotificationTaps() {
  const router = useRouter();
  useEffect(
    () =>
      vadeNotifications?.onTap((path) => {
        if (isAlertPath(path)) router.push(path as Parameters<typeof router.push>[0]);
      }),
    [router],
  );
  return null;
}

export default function RootLayout() {
  const scheme = useColorScheme();
  return (
    // One read of the window (text size and width) for every screen, instead of one per row.
    <TextScaleProvider>
      <ThemeProvider value={scheme === 'dark' ? DarkTheme : DefaultTheme}>
        {/* One market snapshot and refresh for every screen; the freshness banners keep their own clock. */}
        <MarketProvider>
          {/* One funds snapshot and refresh for the Funds tab and fund details, loaded on first use. */}
          <FundsProvider>
            {/* The pinned funds, shared by the Funds tab and fund details; reading them downloads nothing. */}
            <PinsProvider>
              {/* The pinned contracts, shared by the board and contract details; reading them downloads nothing. */}
              <ContractPinsProvider>
                {/* The contract and spot alerts, checked against every snapshot MarketProvider delivers; they fetch nothing. */}
                <AlertsProvider>
                  {/* Each market's history archive, loaded when one of its contracts or its spot screen first opens (never by the board). */}
                  <ContractHistoryProvider>
                    <NotificationTaps />
                    <Stack>
                      <Stack.Screen name="(tabs)" options={TABS_OPTIONS} />
                      <Stack.Screen name="contract/[market]/[symbol]" options={CONTRACT_OPTIONS} />
                      <Stack.Screen name="spot/[market]" options={SPOT_OPTIONS} />
                      <Stack.Screen name="fund/[code]" options={FUND_OPTIONS} />
                    </Stack>
                  </ContractHistoryProvider>
                </AlertsProvider>
              </ContractPinsProvider>
            </PinsProvider>
          </FundsProvider>
        </MarketProvider>
        <StatusBar style="auto" />
      </ThemeProvider>
    </TextScaleProvider>
  );
}
