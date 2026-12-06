import { useRouter, useTheme } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, Text } from 'react-native';

import { ContractRow } from '../../components/ContractRow.tsx';
import { CurveSwitcher } from '../../components/CurveSwitcher.tsx';
import { FreshnessBanner } from '../../components/FreshnessBanner.tsx';
import { MarketError, MarketLoading } from '../../components/MarketStatus.tsx';
import { MarketSwitcher } from '../../components/MarketSwitcher.tsx';
import { PinnedContracts } from '../../components/PinnedContracts.tsx';
import { PriceCurve } from '../../components/PriceCurve.tsx';
import { SectionHeader } from '../../components/SectionHeader.tsx';
import { SpotHeader } from '../../components/SpotHeader.tsx';
import { TriggeredAlerts } from '../../components/TriggeredAlerts.tsx';
import { YieldCurve } from '../../components/YieldCurve.tsx';
import { CURVE_PREFERENCE_KEY } from '../../data/market/curve-preference.ts';
import { useAlerts } from '../../hooks/useAlerts.tsx';
import { useCurvePreference } from '../../hooks/useCurvePreference.ts';
import { useMarket } from '../../hooks/useMarket.tsx';
import { useMarketPreference } from '../../hooks/useMarketPreference.ts';
import { useContractPins } from '../../hooks/usePins.tsx';
import { spotAlertButtonOf, triggeredAlertRowsOf } from '../../lib/alerts.ts';
import { CONTRACTS_HEADER, pinnedContractRowsOf } from '../../lib/contract-pins.ts';
import { formatTimestamp } from '../../lib/format.ts';
import { marketTabsOf, selectedMarketOf } from '../../lib/market-select.ts';
import { freshnessBannerOf } from '../../lib/market-state.ts';

export default function FuturesBoardScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const { view, refresh, now } = useMarket();
  const { preferredKey, loaded: marketPreferenceLoaded, select } = useMarketPreference();
  const { curve, loaded: curvePreferenceLoaded, select: selectCurve } = useCurvePreference(CURVE_PREFERENCE_KEY);
  const preferenceLoaded = marketPreferenceLoaded && curvePreferenceLoaded;
  const { pinnedContracts } = useContractPins();
  const { alerts, spotAlertFor } = useAlerts();
  const [pulling, setPulling] = useState(false);

  const onPull = useCallback(() => {
    setPulling(true);
    void refresh().then(() => setPulling(false));
  }, [refresh]);

  const openContract = useCallback(
    (marketKey: string, symbol: string) =>
      router.push({ pathname: '/contract/[market]/[symbol]', params: { market: marketKey, symbol } }),
    [router],
  );
  const openSpot = useCallback(
    (marketKey: string) => router.push({ pathname: '/spot/[market]', params: { market: marketKey } }),
    [router],
  );

  const market = view.kind === 'board' && preferenceLoaded ? selectedMarketOf(view.snapshot, preferredKey) : null;
  const pinnedRows = useMemo(
    () => (market === null ? [] : pinnedContractRowsOf(market, pinnedContracts)),
    [market, pinnedContracts],
  );
  // Every market's alerts past their threshold, not only the selected market's.
  const alertRows = useMemo(
    () => (view.kind === 'board' ? triggeredAlertRowsOf(view.snapshot, alerts) : []),
    [view, alerts],
  );

  // The remembered market and curve are read before the board shows, so it never opens on the wrong one first.
  if (view.kind === 'loading' || (view.kind === 'board' && !preferenceLoaded)) {
    return <MarketLoading />;
  }

  if (view.kind === 'error') {
    return <MarketError message={view.message} onRetry={() => void refresh()} />;
  }

  const { snapshot } = view;
  if (market === null) return <MarketLoading />;
  return (
    <FlatList
      contentInsetAdjustmentBehavior="automatic"
      data={market.contracts}
      keyExtractor={(contract) => contract.symbol}
      renderItem={({ item }) => (
        <ContractRow
          contract={item}
          priceDigits={market.priceDigits}
          onPress={() => openContract(market.key, item.symbol)}
        />
      )}
      initialNumToRender={market.contracts.length}
      refreshControl={<RefreshControl refreshing={pulling} onRefresh={onPull} />}
      ListHeaderComponent={
        <>
          <MarketSwitcher tabs={marketTabsOf(snapshot, preferredKey)} onSelect={select} />
          <FreshnessBanner banner={freshnessBannerOf(snapshot, view.notice, now)} />
          <TriggeredAlerts rows={alertRows} onPressContract={openContract} onPressSpot={openSpot} />
          <SpotHeader
            market={market}
            alertButton={{ ...spotAlertButtonOf(market, spotAlertFor(market.key)), onPress: () => openSpot(market.key) }}
          />
          <CurveSwitcher curve={curve} onSelect={selectCurve} />
          {/* Switching curve mounts the other chart, so its selection starts cleared. */}
          {curve === 'price' ? (
            <PriceCurve market={market} onOpenContract={openContract} />
          ) : (
            <YieldCurve market={market} onOpenContract={openContract} />
          )}
          {/* With pins, the Pinned section ends with the list's "All contracts" heading. */}
          {pinnedRows.length > 0 ? (
            <PinnedContracts market={market} rows={pinnedRows} onPress={openContract} />
          ) : (
            <SectionHeader title={CONTRACTS_HEADER} testID="contracts-header" />
          )}
        </>
      }
      ListFooterComponent={
        <Text style={[styles.caption, { color: colors.text }]} testID="data-caption">
          Data from futuresyield, generated {formatTimestamp(snapshot.generatedAt)}.
        </Text>
      }
    />
  );
}

const styles = StyleSheet.create({
  caption: { fontSize: 12, opacity: 0.6, paddingHorizontal: 20, paddingVertical: 16 },
});
