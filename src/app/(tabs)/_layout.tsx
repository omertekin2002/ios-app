import { Tabs } from 'expo-router/js-tabs';

// Extensionless, so iOS resolves `TabIcons.native.tsx` (SF Symbols) and the web the SVG icons.
import { FundsTabIcon, FuturesTabIcon } from '../../components/TabIcons';

/**
 * The two feeds: the futures board at `/` and the fund list at `/funds`.
 *
 * These tabs draw their header in JavaScript, whose bar doesn't grow with the text size, so its
 * title stays at its size as iOS's own navigation bar titles do; a larger one would be cut off.
 */
export default function TabsLayout() {
  return (
    <Tabs screenOptions={SCREEN_OPTIONS}>
      <Tabs.Screen name="index" options={FUTURES_OPTIONS} />
      <Tabs.Screen name="funds" options={FUNDS_OPTIONS} />
    </Tabs>
  );
}

// Made once, so the tab bar is never handed new options objects.
const SCREEN_OPTIONS = { headerTitleAllowFontScaling: false };
const FUTURES_OPTIONS = { title: 'Futures', tabBarIcon: FuturesTabIcon, tabBarButtonTestID: 'tab-futures' };
const FUNDS_OPTIONS = { title: 'Funds', tabBarIcon: FundsTabIcon, tabBarButtonTestID: 'tab-funds' };
