import { Tabs } from 'expo-router/js-tabs';

import { FundsTabIcon, FuturesTabIcon } from '../../components/TabIcons.tsx';

/**
 * The two feeds: the futures board at `/` and the fund list at `/funds`.
 *
 * These tabs draw their header in JavaScript, whose bar doesn't grow with the text size, so its
 * title stays at its size as iOS's own navigation bar titles do; a larger one would be cut off.
 */
export default function TabsLayout() {
  return (
    <Tabs screenOptions={{ headerTitleAllowFontScaling: false }}>
      <Tabs.Screen
        name="index"
        options={{ title: 'Futures', tabBarIcon: FuturesTabIcon, tabBarButtonTestID: 'tab-futures' }}
      />
      <Tabs.Screen
        name="funds"
        options={{ title: 'Funds', tabBarIcon: FundsTabIcon, tabBarButtonTestID: 'tab-funds' }}
      />
    </Tabs>
  );
}
