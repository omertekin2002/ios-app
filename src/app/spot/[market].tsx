import { Stack, useLocalSearchParams, useRouter, useTheme } from '../../nav';
import { useCallback, useMemo, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { AlertEditor, type AlertTarget } from '../../components/AlertEditor.tsx';
import { MarketFreshnessBanner } from '../../components/FreshnessBanner.tsx';
import { MarketError, MarketLoading, MarketMessage } from '../../components/MarketStatus.tsx';
import { SpotHeader } from '../../components/SpotHeader.tsx';
import { SpotHistory } from '../../components/SpotHistory.tsx';
import { SpotPace } from '../../components/SpotPace.tsx';
import { useRefreshContractHistory } from '../../hooks/useContractHistory.tsx';
import { useMarket } from '../../hooks/useMarket.tsx';
import { marketOf, spotName } from '../../lib/alerts.ts';
import { spotUpdatedText } from '../../lib/board.ts';
import { MARKET_NO_LONGER_LISTED } from '../../lib/contract-detail.ts';
import { formatTimestamp } from '../../lib/format.ts';

/** A route parameter as one string (Expo Router gives an array for repeated parameters). */
function param(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

/**
 * A market's spot screen, opened from the board's spot alert button or a spot row in its Alerts
 * section: the spot price, its change and its published update time, then the "History" section (the
 * spot futuresyield published at each archived close), then, when the market publishes one, the
 * "Past pace" section (futuresyield's published pace of the spot over past windows, not a forecast),
 * then the "Alert" section that sets one alert on the published spot price. A market the current file
 * doesn't list shows "This market is no longer listed." with its saved alert, which can be removed,
 * and no chart.
 */
export default function SpotDetailScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ market: string }>();
  const { view, refresh } = useMarket();
  const refreshHistory = useRefreshContractHistory();
  const [pulling, setPulling] = useState(false);

  const snapshot = view.kind === 'board' ? view.snapshot : null;
  const marketKey = param(params.market);

  // Pull to refresh also refreshes the market's history archive (its section has already loaded it).
  const onPull = useCallback(() => {
    setPulling(true);
    void Promise.all([refresh(), refreshHistory(marketKey)]).then(() => setPulling(false));
  }, [refresh, refreshHistory, marketKey]);

  const retry = useCallback(() => void refresh(), [refresh]);

  const backToBoard = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }, [router]);

  // Recomputed on every refresh, so a market dropped while the screen is open shows the state below.
  const market = useMemo(
    () => (snapshot === null || marketKey === '' ? null : marketOf(snapshot, marketKey)),
    [snapshot, marketKey],
  );
  const title = market === null ? (marketKey === '' ? 'Spot' : spotName(marketKey)) : spotName(market.pair);
  const screenOptions = useMemo(() => ({ title }), [title]);

  const alertTarget = useMemo<AlertTarget | null>(
    () =>
      market !== null
        ? { kind: 'spot', market: market.key, pair: market.pair, priceDigits: market.priceDigits }
        : marketKey === ''
          ? null
          : { kind: 'spot', market: marketKey, pair: marketKey, priceDigits: null },
    [market, marketKey],
  );

  const refreshControl = useMemo(
    () => <RefreshControl refreshing={pulling} onRefresh={onPull} />,
    [pulling, onPull],
  );

  if (view.kind === 'loading') return <MarketLoading />;

  if (view.kind === 'error') {
    return <MarketError message={view.message} onRetry={retry} />;
  }

  if (market === null) {
    return (
      <>
        <Stack.Screen options={screenOptions} />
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
          {alertTarget === null ? null : (
            <View style={styles.unlistedAlert}>
              <AlertEditor target={alertTarget} reference={view.snapshot.generatedAt} editable={false} />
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
      refreshControl={refreshControl}
      testID="spot-detail">
      <Stack.Screen options={screenOptions} />
      <MarketFreshnessBanner snapshot={view.snapshot} notice={view.notice} />
      <SpotHeader market={market} />
      <Text style={[styles.updated, { color: colors.text }]} testID="spot-updated">
        {spotUpdatedText(market)}
      </Text>
      <SpotHistory market={market.key} />
      {/* Only when the market publishes a trend: no empty heading for EUR/TRY or XAU/TRY. */}
      <SpotPace market={market} />
      {/* Below the History chart and the pace, outside the chart's touch area. */}
      {alertTarget === null ? null : <AlertEditor target={alertTarget} reference={view.snapshot.generatedAt} />}
      <Text style={[styles.caption, { color: colors.text }]} testID="data-caption">
        Data from futuresyield, generated {formatTimestamp(view.snapshot.generatedAt)}.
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
