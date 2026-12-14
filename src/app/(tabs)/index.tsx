import { useRouter, useTheme } from '../../nav';
import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, type ColorValue } from 'react-native';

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
import { TriggeredAlerts } from '../../components/TriggeredAlerts.tsx';
import { YieldCurve } from '../../components/YieldCurve.tsx';
import { CURVE_PREFERENCE_KEY } from '../../data/market/curve-preference.ts';
import type { Contract } from '../../data/market/schema.ts';
import { useAlerts } from '../../hooks/useAlerts.tsx';
import { useCurvePreference } from '../../hooks/useCurvePreference.ts';
import { useMarket } from '../../hooks/useMarket.tsx';
import { useMarketPreference } from '../../hooks/useMarketPreference.ts';
import { useContractPins } from '../../hooks/usePins.tsx';
import { useSeenYields } from '../../hooks/useSeenYields.ts';
import { spotAlertButtonOf, triggeredAlertRowsOf } from '../../lib/alerts.ts';
import { CONTRACTS_HEADER, pinnedContractRowsOf } from '../../lib/contract-pins.ts';
import { formatTimestamp } from '../../lib/format.ts';
import { lastUpdateCuesOf, type LastUpdateCue } from '../../lib/last-update.ts';
import { marketTabsOf, selectedMarketOf } from '../../lib/market-select.ts';
import { earlierYieldsOf } from '../../lib/seen-yields.ts';

type BoardContractRowProps = {
  marketKey: string;
  contract: Contract;
  priceDigits: number;
  /** The contract's earlier published yield to show, or `null` (see `lib/seen-yields.ts`). */
  earlierYield: number | null;
  /** The contract's last-update cue, or `null` (see `lib/last-update.ts`). */
  lastUpdate: LastUpdateCue | null;
  onOpen: (marketKey: string, symbol: string) => void;
};

/**
 * One row of the board's full list. Its press handler is made once per row, so a re-render of the
 * board passes every row the same props.
 */
const BoardContractRow = memo(function BoardContractRow({
  marketKey,
  contract,
  priceDigits,
  earlierYield,
  lastUpdate,
  onOpen,
}: BoardContractRowProps) {
  const { symbol } = contract;
  const onPress = useCallback(() => onOpen(marketKey, symbol), [onOpen, marketKey, symbol]);
  return (
    <ContractRow
      contract={contract}
      priceDigits={priceDigits}
      earlierYield={earlierYield}
      lastUpdate={lastUpdate}
      onPress={onPress}
    />
  );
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
  try {
    // Tells the engine the board is on screen (the launch is over).
    VadeNative.markBoardReady?.();
  } catch {
    // Nothing depends on it.
  }
}

type BoardContractsProps = {
  marketKey: string;
  contracts: readonly Contract[];
  priceDigits: number;
  /** Each contract's earlier published yield to show, by symbol; absent when it shows none. */
  earlierYields: ReadonlyMap<string, number>;
  /** Each contract's last-update cue, by symbol; absent when it shows none. */
  lastUpdates: ReadonlyMap<string, LastUpdateCue>;
  onOpen: (marketKey: string, symbol: string) => void;
};

/** The board's full contract list: every contract of the market, rendered at once (3 to 16 rows). */
const BoardContracts = memo(function BoardContracts({
  marketKey,
  contracts,
  priceDigits,
  earlierYields,
  lastUpdates,
  onOpen,
}: BoardContractsProps) {
  return (
    <>
      {contracts.map((contract) => (
        <BoardContractRow
          key={contract.symbol}
          marketKey={marketKey}
          contract={contract}
          priceDigits={priceDigits}
          earlierYield={earlierYields.get(contract.symbol) ?? null}
          lastUpdate={lastUpdates.get(contract.symbol) ?? null}
          onOpen={onOpen}
        />
      ))}
    </>
  );
});

/** The caption under the list. */
const DataCaption = memo(function DataCaption({ generatedAt, color }: { generatedAt: string; color: ColorValue }) {
  return (
    <Text style={[styles.caption, { color }]} testID="data-caption">
      Data from futuresyield, generated {formatTimestamp(generatedAt)}.
    </Text>
  );
});

export default function FuturesBoardScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const { view, refresh } = useMarket();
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
  // The yields as the board last showed them before this visit; saved again as each snapshot shows.
  const seenBaseline = useSeenYields(market, snapshot?.generatedAt ?? null);
  const earlierYields = useMemo(
    () => earlierYieldsOf(seenBaseline, market?.contracts ?? []),
    [seenBaseline, market],
  );
  // Rows whose contract last traded on an earlier day than the file's market date say when.
  const marketDate = snapshot?.marketDate ?? '';
  const lastUpdates = useMemo(
    () => lastUpdateCuesOf(market?.contracts ?? [], marketDate),
    [market, marketDate],
  );
  const pinnedRows = useMemo(
    () => (market === null ? [] : pinnedContractRowsOf(market, pinnedContracts)),
    [market, pinnedContracts],
  );
  // Every market's alerts past their threshold, not only the selected market's.
  const alertRows = useMemo(
    () => (snapshot === null ? [] : triggeredAlertRowsOf(snapshot, alerts)),
    [snapshot, alerts],
  );

  const marketKey = market?.key ?? null;
  const spotAlert = marketKey === null ? null : spotAlertFor(marketKey);
  const onOpenSpot = useCallback(() => {
    if (marketKey !== null) openSpot(marketKey);
  }, [openSpot, marketKey]);
  const spotAlertButton = useMemo(
    () => (market === null ? undefined : { ...spotAlertButtonOf(market, spotAlert), onPress: onOpenSpot }),
    [market, spotAlert, onOpenSpot],
  );

  const refreshControl = useMemo(
    () => <RefreshControl refreshing={pulling} onRefresh={onPull} />,
    [pulling, onPull],
  );

  const retry = useCallback(() => void refresh(), [refresh]);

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
    return <MarketError message={view.message} onRetry={retry} />;
  }

  if (market === null || snapshot === null) return <MarketLoading />;
  // Each section is its own memoized element, so a change (the curve, a pin, an alert, the notice)
  // re-renders only the section it touches.
  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" refreshControl={refreshControl}>
      <MarketSwitcher tabs={marketTabs} onSelect={select} />
      <MarketFreshnessBanner snapshot={snapshot} notice={notice} />
      <TriggeredAlerts rows={alertRows} onPressContract={openContract} onPressSpot={openSpot} />
      <SpotHeader market={market} alertButton={spotAlertButton} />
      <CurveSwitcher curve={curve} onSelect={selectCurve} />
      {/* Switching curve mounts the other chart, so its selection starts cleared. */}
      {curve === 'price' ? (
        <PriceCurve market={market} onOpenContract={openContract} />
      ) : (
        <YieldCurve market={market} onOpenContract={openContract} />
      )}
      {/* With pins, the Pinned section ends with the list's "All contracts" heading. */}
      {pinnedRows.length > 0 ? (
        <PinnedContracts
          market={market}
          rows={pinnedRows}
          earlierYields={earlierYields}
          lastUpdates={lastUpdates}
          onPress={openContract}
        />
      ) : (
        <SectionHeader title={CONTRACTS_HEADER} testID="contracts-header" />
      )}
      <BoardContracts
        marketKey={market.key}
        contracts={market.contracts}
        priceDigits={market.priceDigits}
        earlierYields={earlierYields}
        lastUpdates={lastUpdates}
        onOpen={openContract}
      />
      <DataCaption generatedAt={snapshot.generatedAt} color={colors.text} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  caption: { fontSize: 12, opacity: 0.6, paddingHorizontal: 20, paddingVertical: 16 },
});
