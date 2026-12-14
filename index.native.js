// The iOS entry. It loads no Expo Router and no `expo` package: it registers the app with React
// Native directly and navigates with `src/nav/index.native.tsx` on `react-native-screens`, so the
// iOS build links and evaluates only what the app uses (see `expo.autolinking.ios.exclude` in
// `package.json`). The web starts from `index.js`, Expo Router's own entry, with `src/app/_layout.tsx`.
//
// The screens below are the same files Expo Router serves on the web from `src/app`, and the routes
// and header options match `src/app/_layout.tsx` and `src/app/(tabs)/_layout.tsx`: change them
// together.

import { AppRegistry, StatusBar, useColorScheme } from 'react-native';

import { VadeNative } from './modules/vade-native/src/index';
// Extensionless, so iOS resolves `TabIcons.native.tsx` (SF Symbols).
import { FundsTabIcon, FuturesTabIcon } from './src/components/TabIcons';
import { AlertsProvider } from './src/hooks/useAlerts.tsx';
import { ContractHistoryProvider } from './src/hooks/useContractHistory.tsx';
import { FundsProvider } from './src/hooks/useFunds.tsx';
import { MarketProvider } from './src/hooks/useMarket.tsx';
import { ContractPinsProvider, PinsProvider } from './src/hooks/usePins.tsx';
import { TextScaleProvider } from './src/hooks/useTextScale.ts';
import { separatorsFromLocales, setNumberSeparators } from './src/lib/separators.ts';
// Extensionless, so iOS resolves `src/nav/index.native.tsx`.
import { DarkTheme, DefaultTheme, NativeAppShell, SafeAreaInsetsProvider, ThemeProvider } from './src/nav';

// Every number on screen uses the region's decimal and grouping separators, read once before the
// first screen renders; `.` and `,` when they can't be read.
try {
  const separators = VadeNative?.getLocaleSeparatorsSync?.();
  if (separators != null) {
    setNumberSeparators(
      separatorsFromLocales([{ decimalSeparator: separators.decimal, digitGroupingSeparator: separators.group }]),
    );
  }
} catch {
  // Keep the default separators.
}

// Each screen is required inside a function, so its module is evaluated the first time it shows
// (whatever the bundler does with imports): launch evaluates the board, and the fund list and the
// details wait until opened. Extensionless, as Metro resolves them.

/** The two feeds: the futures board at `/` and the fund list at `/funds` (`src/app/(tabs)/_layout.tsx`). */
const TABS = [
  {
    path: '/',
    title: 'Futures',
    testID: 'tab-futures',
    icon: FuturesTabIcon,
    screen: () => require('./src/app/(tabs)/index').default,
  },
  {
    path: '/funds',
    title: 'Funds',
    testID: 'tab-funds',
    icon: FundsTabIcon,
    screen: () => require('./src/app/(tabs)/funds').default,
  },
];

/** The detail screens, with the header options `src/app/_layout.tsx` gives them. */
const ROUTES = [
  {
    pattern: '/contract/[market]/[symbol]',
    tab: '/',
    // Back by swiping from the left edge only, here and on a fund: on iOS 26 a sideways drag
    // anywhere would also go back, and a drag along the history chart reads it instead.
    options: { title: 'Contract', headerLargeTitle: false, headerBackTitle: 'Board', fullScreenGestureEnabled: false },
    screen: () => require('./src/app/contract/[market]/[symbol]').default,
  },
  {
    pattern: '/spot/[market]',
    tab: '/',
    // Back by swiping from the left edge only, so a sideways drag along the history chart reads it.
    options: { title: 'Spot', headerLargeTitle: false, headerBackTitle: 'Board', fullScreenGestureEnabled: false },
    screen: () => require('./src/app/spot/[market]').default,
  },
  {
    pattern: '/fund/[code]',
    tab: '/funds',
    // Back by swiping from the left edge only: on iOS 26 a sideways drag anywhere would also go
    // back, and a drag along the price chart reads it instead.
    options: { title: 'Fund', headerLargeTitle: false, headerBackTitle: 'Funds', fullScreenGestureEnabled: false },
    screen: () => require('./src/app/fund/[code]').default,
  },
];

function NativeRoot() {
  const scheme = useColorScheme();
  return (
    // The window's insets, read from the native engine while the first render is built, so the first
    // commit already lays out the screen instead of waiting a round trip for them.
    <SafeAreaInsetsProvider>
      {/* One read of the window (text size and width) for every screen, instead of one per row. */}
      <TextScaleProvider>
        <ThemeProvider value={scheme === 'dark' ? DarkTheme : DefaultTheme}>
          {/* One market snapshot and refresh for every screen; the freshness banners keep their own clock. */}
          <MarketProvider>
            {/* One funds feed for the Funds tab and fund details, mounted on first use (nothing at launch). */}
            <FundsProvider>
              {/* The pinned funds, shared by the Funds tab and fund details; read on first use, not at launch. */}
              <PinsProvider>
                {/* The pinned contracts, shared by the board and contract details; reading them downloads nothing. */}
                <ContractPinsProvider>
                  {/* The contract and spot alerts, checked against every snapshot MarketProvider delivers; they fetch nothing. */}
                  <AlertsProvider>
                    {/* Each market's history archive, loaded when one of its contracts or its spot screen first opens (never by the board). */}
                    <ContractHistoryProvider>
                      <NativeAppShell tabs={TABS} routes={ROUTES} />
                    </ContractHistoryProvider>
                  </AlertsProvider>
                </ContractPinsProvider>
              </PinsProvider>
            </FundsProvider>
          </MarketProvider>
          {/* Light text on the dark theme, dark on the light one, as `expo-status-bar`'s "auto". */}
          <StatusBar barStyle={scheme === 'dark' ? 'light-content' : 'dark-content'} />
        </ThemeProvider>
      </TextScaleProvider>
    </SafeAreaInsetsProvider>
  );
}

// `main` is the module name Expo's iOS app delegate starts.
AppRegistry.registerComponent('main', () => NativeRoot);
