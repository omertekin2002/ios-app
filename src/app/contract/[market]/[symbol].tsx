import { Stack, useLocalSearchParams, useRouter, useTheme } from '../../../nav';
import { useCallback, useMemo, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { AlertEditor, type AlertTarget } from '../../../components/AlertEditor.tsx';
// Extensionless, so iOS resolves `ContractHistory.native.tsx` (native VadeChartView) and the web the SVG chart.
import { ContractHistory } from '../../../components/ContractHistory';
import { DetailRow } from '../../../components/DetailRow.tsx';
import { MarketFreshnessBanner } from '../../../components/FreshnessBanner.tsx';
import { MarketError, MarketLoading, MarketMessage } from '../../../components/MarketStatus.tsx';
import { PinButton } from '../../../components/PinButton.tsx';
import { SectionHeader } from '../../../components/SectionHeader.tsx';
import { useRefreshContractHistory } from '../../../hooks/useContractHistory.tsx';
import { useMarket } from '../../../hooks/useMarket.tsx';
import { useContractPins } from '../../../hooks/usePins.tsx';
import {
  contractDetailGroups,
  contractDetailTitle,
  findContract,
  NO_LONGER_LISTED,
} from '../../../lib/contract-detail.ts';
import { formatTimestamp } from '../../../lib/format.ts';

/** A route parameter as one string (Expo Router gives an array for repeated parameters). */
function param(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

export default function ContractDetailScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ market: string; symbol: string }>();
  const { view, refresh } = useMarket();
  const { isPinned, togglePin } = useContractPins();
  const refreshHistory = useRefreshContractHistory();
  const [pulling, setPulling] = useState(false);

  const snapshot = view.kind === 'board' ? view.snapshot : null;
  const marketKey = param(params.market);
  const symbol = param(params.symbol);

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

  // Recomputed on every refresh, so a contract dropped while the screen is open shows the state below.
  const match = useMemo(
    () => (snapshot === null ? null : findContract(snapshot, marketKey, symbol)),
    [snapshot, marketKey, symbol],
  );

  // Also on the "no longer listed" state, so a pin whose contract dropped out of the file can be
  // removed. Made again only when the pin changes, so the native header isn't updated on every render.
  const pinned = isPinned(marketKey, symbol);
  const onTogglePin = useCallback(() => togglePin(marketKey, symbol), [togglePin, marketKey, symbol]);
  const pinButton = useCallback(
    () => <PinButton name={symbol} pinned={pinned} onToggle={onTogglePin} testID="contract-pin" />,
    [symbol, pinned, onTogglePin],
  );
  const headerRight = marketKey === '' || symbol === '' ? undefined : pinButton;
  const title = match === null ? 'Contract' : contractDetailTitle(match.contract, match.market);
  const screenOptions = useMemo(() => ({ title, headerRight }), [title, headerRight]);

  const alertTarget = useMemo<AlertTarget | null>(
    () =>
      match !== null
        ? { kind: 'contract', market: match.market.key, symbol: match.contract.symbol }
        : marketKey === '' || symbol === ''
          ? null
          : { kind: 'contract', market: marketKey, symbol },
    [match, marketKey, symbol],
  );

  // Built once per contract and refresh: a pin toggle or a pull to refresh re-renders none of the rows.
  const groups = useMemo(
    () =>
      match === null
        ? null
        : contractDetailGroups(match.contract, match.market).map((group) => (
            <View key={group.key} testID={`detail-group-${group.key}`}>
              <SectionHeader title={group.heading} spaced testID={`detail-heading-${group.key}`} />
              {group.rows.map((row) => (
                <DetailRow key={row.key} row={row} />
              ))}
            </View>
          )),
    [match],
  );
  const refreshControl = useMemo(
    () => <RefreshControl refreshing={pulling} onRefresh={onPull} />,
    [pulling, onPull],
  );

  if (view.kind === 'loading') return <MarketLoading />;

  if (view.kind === 'error') {
    return <MarketError message={view.message} onRetry={retry} />;
  }

  if (match === null) {
    return (
      <>
        <Stack.Screen options={screenOptions} />
        {/* Scrolls, so a saved alert's status stays readable at the largest text sizes. */}
        <ScrollView contentContainerStyle={styles.unlisted} testID="contract-not-listed-scroll">
          <MarketMessage
            message={NO_LONGER_LISTED}
            action="Back to the board"
            onAction={backToBoard}
            testID="contract-not-listed"
            actionTestID="contract-back"
          />
          {/* A saved alert stays when its contract leaves the file; it shows here and can be removed. */}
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
      testID="contract-detail">
      <Stack.Screen options={screenOptions} />
      <MarketFreshnessBanner snapshot={view.snapshot} notice={view.notice} />
      <ContractHistory market={match.market.key} symbol={match.contract.symbol} />
      {/* Below the History chart, outside its touch area. */}
      {alertTarget === null ? null : <AlertEditor target={alertTarget} reference={view.snapshot.generatedAt} />}
      {groups}
      <Text style={[styles.caption, { color: colors.text }]} testID="data-caption">
        Data from futuresyield, generated {formatTimestamp(view.snapshot.generatedAt)}.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  caption: { fontSize: 12, opacity: 0.6, paddingHorizontal: 20, paddingVertical: 16 },
  // The message stays centred in the space the alert leaves.
  unlisted: { flexGrow: 1 },
  unlistedAlert: { paddingBottom: 32 },
});
