import { useRouter, useTheme } from '../../nav';
import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, Text, type ListRenderItem } from 'react-native';

import { VadeNative } from '../../../modules/vade-native/src/index';
import { ContractRow } from '../../components/ContractRow.tsx';
import { CurveSwitcher } from '../../components/CurveSwitcher.tsx';
import { MarketFreshnessBanner } from '../../components/FreshnessBanner.tsx';
import { MarketError, MarketLoading } from '../../components/MarketStatus.tsx';
import { MarketSwitcher } from '../../components/MarketSwitcher.tsx';
import { PinnedContracts } from '../../components/PinnedContracts.tsx';
import { PriceCurve } from '../../components/PriceCurve.tsx';
import { SectionHeader } from '../../components/SectionHeader.tsx';
import { SpotHeader } from '../../components/SpotHeader.tsx';
import { YieldCurve } from '../../components/YieldCurve.tsx';
import type { Contract } from '../../data/market/schema.ts';
import { useCurvePreference } from '../../hooks/useCurvePreference.ts';
import { useMarket } from '../../hooks/useMarket.tsx';
import { useMarketPreference } from '../../hooks/useMarketPreference.ts';
import { useContractPins } from '../../hooks/usePins.tsx';
import { CONTRACTS_HEADER, pinnedContractRowsOf } from '../../lib/contract-pins.ts';
import { formatTimestamp } from '../../lib/format.ts';
import { marketTabsOf, selectedMarketOf } from '../../lib/market-select.ts';

const keyExtractor = (contract: Contract) => contract.symbol;

type BoardContractRowProps = {
  marketKey: string;
  contract: Contract;
  priceDigits: number;
  onOpen: (marketKey: string, symbol: string) => void;
};

/**
 * One row of the board's full list. Its press handler is made once per row, so `renderItem` stays
 * one stable function and a re-render of the board passes every row the same props.
 */
const BoardContractRow = memo(function BoardContractRow({
  marketKey,
  contract,
  priceDigits,
  onOpen,
}: BoardContractRowProps) {
  const { symbol } = contract;
  const onPress = useCallback(() => onOpen(marketKey, symbol), [onOpen, marketKey, symbol]);
  return <ContractRow contract={contract} priceDigits={priceDigits} onPress={onPress} />;
});

/** Whether `board_ready` has been logged in this process: it measures the launch, so only once. */
let boardReadyLogged = false;

/**
 * Logs, once per launch on iOS, how long after the process started the board first rendered with
 * a market, from the native engine's launch milestones. Nothing on the web.
 */
function logBoardReady(): void {
  if (boardReadyLogged || VadeNative === null) return;
  boardReadyLogged = true;
  try {
    const timings = VadeNative.getBootTimingsSync();
    const since = (start: number | undefined) => (start === undefined ? null : Math.round(timings.nowMs - start));
    const payload = JSON.stringify({
      sinceProcessStartMs: since(timings.processStartMs),
      sinceAppDelegateInitMs: since(timings.appDelegateInitMs),
      sinceDidFinishLaunchingMs: since(timings.didFinishLaunchingMs),
      sinceWarmBootEndMs: since(timings.warmBootEndMs),
      warmBootMs:
        timings.warmBootStartMs === undefined || timings.warmBootEndMs === undefined
          ? null
          : Math.round((timings.warmBootEndMs - timings.warmBootStartMs) * 1000) / 1000,
      earlyFetchMs:
        timings.earlyFetchStartMs === undefined || timings.earlyFetchEndMs === undefined
          ? null
          : Math.round(timings.earlyFetchEndMs - timings.earlyFetchStartMs),
      timings,
    });
    VadeNative.logPerf(`[VADE_PERF] board_ready ${payload}`);
  } catch {
    // A timing read must never break the board.
  }
}

export default function FuturesBoardScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const { view, refresh } = useMarket();
  const { preferredKey, loaded: marketPreferenceLoaded, select } = useMarketPreference();
  const { curve, loaded: curvePreferenceLoaded, select: selectCurve } = useCurvePreference();
  const preferenceLoaded = marketPreferenceLoaded && curvePreferenceLoaded;
  const { pinnedContracts } = useContractPins();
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

  const snapshot = view.kind === 'board' ? view.snapshot : null;
  const notice = view.kind === 'board' ? view.notice : null;
  const market = useMemo(
    () => (snapshot !== null && preferenceLoaded ? selectedMarketOf(snapshot, preferredKey) : null),
    [snapshot, preferenceLoaded, preferredKey],
  );
  const marketTabs = useMemo(
    () => (snapshot === null ? [] : marketTabsOf(snapshot, preferredKey)),
    [snapshot, preferredKey],
  );
  const pinnedRows = useMemo(
    () => (market === null ? [] : pinnedContractRowsOf(market, pinnedContracts)),
    [market, pinnedContracts],
  );

  const marketKey = market?.key ?? '';
  const priceDigits = market?.priceDigits ?? 0;
  const renderItem = useCallback<ListRenderItem<Contract>>(
    ({ item }) => (
      <BoardContractRow marketKey={marketKey} contract={item} priceDigits={priceDigits} onOpen={openContract} />
    ),
    [marketKey, priceDigits, openContract],
  );

  const refreshControl = useMemo(
    () => <RefreshControl refreshing={pulling} onRefresh={onPull} />,
    [pulling, onPull],
  );

  // Built only when what it shows changes; the freshness banner keeps its own clock.
  const listHeader = useMemo(
    () =>
      market === null || snapshot === null ? undefined : (
        <>
          <MarketSwitcher tabs={marketTabs} onSelect={select} />
          <MarketFreshnessBanner snapshot={snapshot} notice={notice} />
          <SpotHeader market={market} />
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
      ),
    [market, snapshot, notice, marketTabs, select, curve, selectCurve, openContract, pinnedRows],
  );

  const generatedAt = snapshot?.generatedAt ?? null;
  const listFooter = useMemo(
    () =>
      generatedAt === null ? undefined : (
        <Text style={[styles.caption, { color: colors.text }]} testID="data-caption">
          Data from futuresyield, generated {formatTimestamp(generatedAt)}.
        </Text>
      ),
    [generatedAt, colors.text],
  );

  // The first frame with a market on screen: how long the launch took (iOS only).
  const boardShown = market !== null;
  useEffect(() => {
    if (boardShown) logBoardReady();
  }, [boardShown]);

  // The remembered market and curve are read before the board shows, so it never opens on the wrong one first.
  if (view.kind === 'loading' || (view.kind === 'board' && !preferenceLoaded)) {
    return <MarketLoading />;
  }

  if (view.kind === 'error') {
    return <MarketError message={view.message} onRetry={() => void refresh()} />;
  }

  if (market === null) return <MarketLoading />;
  return (
    <FlatList
      contentInsetAdjustmentBehavior="automatic"
      data={market.contracts}
      keyExtractor={keyExtractor}
      renderItem={renderItem}
      strictMode
      initialNumToRender={market.contracts.length}
      refreshControl={refreshControl}
      ListHeaderComponent={listHeader}
      ListFooterComponent={listFooter}
    />
  );
}

const styles = StyleSheet.create({
  caption: { fontSize: 12, opacity: 0.6, paddingHorizontal: 20, paddingVertical: 16 },
});
