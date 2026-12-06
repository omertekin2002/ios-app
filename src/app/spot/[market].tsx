import { Stack, useLocalSearchParams, useRouter, useTheme } from 'expo-router';
import { useCallback, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { AlertEditor } from '../../components/AlertEditor.tsx';
import { FreshnessBanner } from '../../components/FreshnessBanner.tsx';
import { MarketError, MarketLoading, MarketMessage } from '../../components/MarketStatus.tsx';
import { SpotHeader } from '../../components/SpotHeader.tsx';
import { useMarket } from '../../hooks/useMarket.tsx';
import { marketOf, spotName } from '../../lib/alerts.ts';
import { spotUpdatedText } from '../../lib/board.ts';
import { MARKET_NO_LONGER_LISTED } from '../../lib/contract-detail.ts';
import { formatTimestamp } from '../../lib/format.ts';
import { freshnessBannerOf } from '../../lib/market-state.ts';

/** A route parameter as one string (Expo Router gives an array for repeated parameters). */
function param(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

/**
 * A market's spot screen, opened from the board's spot alert button or a spot row in its Alerts
 * section: the spot price, its change and its published update time, then the "Alert" section that
 * sets one alert on the published spot price. A market the current file doesn't list shows "This
 * market is no longer listed." with its saved alert, which can be removed.
 */
export default function SpotDetailScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ market: string }>();
  const { view, refresh, now } = useMarket();
  const [pulling, setPulling] = useState(false);
  const marketKey = param(params.market);

  const onPull = useCallback(() => {
    setPulling(true);
    void refresh().then(() => setPulling(false));
  }, [refresh]);

  const backToBoard = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }, [router]);

  if (view.kind === 'loading') return <MarketLoading />;

  if (view.kind === 'error') {
    return <MarketError message={view.message} onRetry={() => void refresh()} />;
  }

  const { snapshot } = view;
  // Recomputed on every refresh, so a market dropped while the screen is open shows the state below.
  const market = marketKey === '' ? null : marketOf(snapshot, marketKey);
  if (market === null) {
    return (
      <>
        <Stack.Screen options={{ title: marketKey === '' ? 'Spot' : spotName(marketKey) }} />
        {/* Scrolls, so a saved alert's status stays readable at the largest text sizes. */}
        <ScrollView contentContainerStyle={styles.unlisted} testID="spot-not-listed-scroll">
          <MarketMessage
            message={MARKET_NO_LONGER_LISTED}
            action="Back to the board"
            onAction={backToBoard}
            testID="spot-not-listed"
            actionTestID="spot-back"
          />
          {/* A saved alert stays when its market leaves the file; it shows here and can be removed. */}
          {marketKey === '' ? null : (
            <View style={styles.unlistedAlert}>
              <AlertEditor
                target={{ kind: 'spot', market: marketKey, pair: marketKey, priceDigits: null }}
                reference={snapshot.generatedAt}
                editable={false}
              />
            </View>
          )}
        </ScrollView>
      </>
    );
  }

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      // A tap on Save or Remove while the keyboard is up presses the button (and keeps the keyboard).
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
      refreshControl={<RefreshControl refreshing={pulling} onRefresh={onPull} />}
      testID="spot-detail">
      <Stack.Screen options={{ title: spotName(market.pair) }} />
      <FreshnessBanner banner={freshnessBannerOf(snapshot, view.notice, now)} />
      <SpotHeader market={market} />
      <Text style={[styles.updated, { color: colors.text }]} testID="spot-updated">
        {spotUpdatedText(market)}
      </Text>
      <AlertEditor
        target={{ kind: 'spot', market: market.key, pair: market.pair, priceDigits: market.priceDigits }}
        reference={snapshot.generatedAt}
      />
      <Text style={[styles.caption, { color: colors.text }]} testID="data-caption">
        Data from futuresyield, generated {formatTimestamp(snapshot.generatedAt)}.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  updated: { fontSize: 13, opacity: 0.6, paddingHorizontal: 20, marginTop: -8 },
  caption: { fontSize: 12, opacity: 0.6, paddingHorizontal: 20, paddingVertical: 16 },
  // The message stays centred in the space the alert leaves.
  unlisted: { flexGrow: 1 },
  unlistedAlert: { paddingBottom: 32 },
});
