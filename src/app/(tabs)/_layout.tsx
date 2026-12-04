import { Tabs } from 'expo-router/js-tabs';

import { FundsTabIcon, FuturesTabIcon } from '../../components/TabIcons.tsx';

/** The two feeds: the futures board at `/` and the fund list at `/funds`. */
export default function TabsLayout() {
  return (
    <Tabs>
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
