// The iOS entry. It loads no Expo Router and no `expo` package: it registers the app with React
// Native directly and navigates with `src/nav/index.native.tsx` on `react-native-screens`, so the
// iOS build links and evaluates only what the app uses (see `expo.autolinking.ios.exclude` in
// `package.json`). The web starts from `index.js`, Expo Router's own entry, with `src/app/_layout.tsx`.
//
// The screens below are the same files Expo Router serves on the web from `src/app`, and the routes
// and header options match `src/app/_layout.tsx` and `src/app/(tabs)/_layout.tsx`: change them
// together.

import { AppRegistry, StatusBar, useColorScheme } from 'react-native';
import { initialWindowMetrics, SafeAreaProvider } from 'react-native-safe-area-context';

import { VadeNative } from './modules/vade-native/src/index';
import FundsScreen from './src/app/(tabs)/funds.tsx';
import FuturesBoardScreen from './src/app/(tabs)/index.tsx';
import ContractDetailScreen from './src/app/contract/[market]/[symbol].tsx';
import FundDetailScreen from './src/app/fund/[code].tsx';
// Extensionless, so iOS resolves `TabIcons.native.tsx` (SF Symbols).
import { FundsTabIcon, FuturesTabIcon } from './src/components/TabIcons';
import { FundsProvider } from './src/hooks/useFunds.tsx';
import { MarketProvider } from './src/hooks/useMarket.tsx';
import { ContractPinsProvider, PinsProvider } from './src/hooks/usePins.tsx';
import { TextScaleProvider } from './src/hooks/useTextScale.ts';
import { separatorsFromLocales, setNumberSeparators } from './src/lib/separators.ts';
// Extensionless, so iOS resolves `src/nav/index.native.tsx`.
import { DarkTheme, DefaultTheme, NativeAppShell, ThemeProvider } from './src/nav';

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

// Each screen is read through a function, so with inline requires its module is evaluated the first
// time it shows: launch evaluates the board, and the fund list and details wait until opened.

/** The two feeds: the futures board at `/` and the fund list at `/funds` (`src/app/(tabs)/_layout.tsx`). */
const TABS = [
  { path: '/', title: 'Futures', testID: 'tab-futures', icon: FuturesTabIcon, screen: () => FuturesBoardScreen },
  { path: '/funds', title: 'Funds', testID: 'tab-funds', icon: FundsTabIcon, screen: () => FundsScreen },
];

/** The detail screens, with the header options `src/app/_layout.tsx` gives them. */
const ROUTES = [
  {
    pattern: '/contract/[market]/[symbol]',
    tab: '/',
    options: { title: 'Contract', headerLargeTitle: false, headerBackTitle: 'Board' },
    screen: () => ContractDetailScreen,
  },
  {
    pattern: '/fund/[code]',
    tab: '/funds',
    // Back by swiping from the left edge only: on iOS 26 a sideways drag anywhere would also go
    // back, and a drag along the price chart reads it instead.
    options: { title: 'Fund', headerLargeTitle: false, headerBackTitle: 'Funds', fullScreenGestureEnabled: false },
    screen: () => FundDetailScreen,
  },
];

function NativeRoot() {
  const scheme = useColorScheme();
  return (
    // The window's insets as the native module read them at launch, so the first commit already
    // lays out the screen instead of waiting a round trip for them.
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      {/* One read of the window (text size and width) for every screen, instead of one per row. */}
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
                  <NativeAppShell tabs={TABS} routes={ROUTES} />
                </ContractPinsProvider>
              </PinsProvider>
            </FundsProvider>
          </MarketProvider>
          {/* Light text on the dark theme, dark on the light one, as `expo-status-bar`'s "auto". */}
          <StatusBar barStyle={scheme === 'dark' ? 'light-content' : 'dark-content'} />
        </ThemeProvider>
      </TextScaleProvider>
    </SafeAreaProvider>
  );
}

// `main` is the module name Expo's iOS app delegate starts.
AppRegistry.registerComponent('main', () => NativeRoot);
