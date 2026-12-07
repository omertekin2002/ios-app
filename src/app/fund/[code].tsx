import { Stack, useLocalSearchParams, useRouter, useTheme } from '../../nav';
import { useCallback, useMemo, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { DetailRow } from '../../components/DetailRow.tsx';
import { FundsFreshnessBanner } from '../../components/FreshnessBanner.tsx';
import { MarketLoading, MarketMessage } from '../../components/MarketStatus.tsx';
import { PinButton } from '../../components/PinButton.tsx';
// Extensionless, so iOS resolves `PriceChart.native.tsx` (the native chart) and the web the SVG one.
import { PriceChart } from '../../components/PriceChart';
import { SectionHeader } from '../../components/SectionHeader.tsx';
import { useFunds } from '../../hooks/useFunds.tsx';
import { usePins } from '../../hooks/usePins.tsx';
import { useTextScale } from '../../hooks/useTextScale.ts';
import { formatTimestamp } from '../../lib/format.ts';
import {
  findFund,
  FUND_NO_LONGER_LISTED,
  fundDetailHeader,
  fundDetailGroups,
  fundDetailTitle,
} from '../../lib/fund-detail.ts';

/** A route parameter as one string (Expo Router gives an array for repeated parameters). */
function param(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

export default function FundDetailScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ code: string }>();
  // The same snapshot as the Funds tab: opening a fund from the list downloads nothing.
  const { view, refresh } = useFunds();
  const { isPinned, togglePin } = usePins();
  // A long word in a fund's name grows only as far as it still fits a line, so it never breaks mid-word.
  const { wholeWordCap } = useTextScale();
  const [pulling, setPulling] = useState(false);

  const onPull = useCallback(() => {
    setPulling(true);
    void refresh().then(() => setPulling(false));
  }, [refresh]);

  const backToFunds = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/funds');
  }, [router]);

  const snapshot = view.kind === 'list' ? view.snapshot : null;
  const code = param(params.code);
  // Recomputed on every refresh, so a fund dropped while the screen is open shows the state below.
  const fund = useMemo(() => (snapshot === null ? null : findFund(snapshot, code)), [snapshot, code]);

  // Also on the "no longer listed" state, so a pin whose fund dropped out of the file can be removed.
  // Made again only when the pin changes, so the native header isn't updated on every render.
  const pinned = isPinned(code);
  const onTogglePin = useCallback(() => togglePin(code), [togglePin, code]);
  const pinButton = useCallback(
    () => <PinButton name={code} pinned={pinned} onToggle={onTogglePin} testID="fund-pin" />,
    [code, pinned, onTogglePin],
  );
  const headerRight = code === '' ? undefined : pinButton;
  const title = fund === null ? 'Fund' : fundDetailTitle(fund);
  const screenOptions = useMemo(() => ({ title, headerRight }), [title, headerRight]);

  if (view.kind === 'loading') return <MarketLoading label="Loading fund data" testID="fund-detail-loading" />;

  if (view.kind === 'error') {
    return (
      <MarketMessage
        message={view.message}
        action="Try again"
        onAction={() => void refresh()}
        testID="fund-detail-error"
        actionTestID="fund-detail-retry"
      />
    );
  }

  if (fund === null) {
    return (
      <>
        <Stack.Screen options={screenOptions} />
        <MarketMessage
          message={FUND_NO_LONGER_LISTED}
          action="Back to funds"
          onAction={backToFunds}
          testID="fund-not-listed"
          actionTestID="fund-back"
        />
      </>
    );
  }

  const header = fundDetailHeader(fund);
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      refreshControl={<RefreshControl refreshing={pulling} onRefresh={onPull} />}
      testID="fund-detail">
      <Stack.Screen options={screenOptions} />
      <FundsFreshnessBanner fetchedAt={view.snapshot.fetchedAt} notice={view.notice} />
      {/* The screen's heading, read with its umbrella and risk as one element. */}
      <View
        style={styles.header}
        accessible
        accessibilityRole="header"
        accessibilityLabel={header.accessibilityLabel}
        testID="fund-detail-header">
        <Text
          style={[styles.name, { color: colors.text }]}
          maxFontSizeMultiplier={wholeWordCap(header.name, NAME_SIZE)}
          testID="fund-detail-name">
          {header.name}
        </Text>
        <Text
          style={[styles.secondary, { color: colors.text }]}
          maxFontSizeMultiplier={wholeWordCap(header.umbrella, SECONDARY_SIZE)}>
          <Text testID="fund-detail-umbrella">{header.umbrella}</Text> ·{' '}
          <Text testID="fund-detail-risk">{header.risk}</Text>
        </Text>
      </View>
      <PriceChart series={fund.priceHistory} fundCode={fund.code} />
      {fundDetailGroups(fund).map((group) => (
        <View key={group.key} testID={`detail-group-${group.key}`}>
          <SectionHeader title={group.heading} spaced testID={`detail-heading-${group.key}`} />
          {group.rows.map((row) => (
            <DetailRow key={row.key} row={row} />
          ))}
        </View>
      ))}
      <Text style={[styles.caption, { color: colors.text }]} testID="fund-detail-caption">
        Data from fund-returns (TEFAS), fetched {formatTimestamp(view.snapshot.fetchedAt)}.
      </Text>
    </ScrollView>
  );
}

/** The header's font sizes, which their whole-word caps follow. */
const NAME_SIZE = 17;
const SECONDARY_SIZE = 13;

const styles = StyleSheet.create({
  header: { gap: 4, paddingHorizontal: 20, paddingTop: 12, paddingBottom: 12 },
  name: { fontSize: NAME_SIZE, fontWeight: '600' },
  secondary: { fontSize: SECONDARY_SIZE, opacity: 0.6 },
  caption: { fontSize: 12, opacity: 0.6, paddingHorizontal: 20, paddingVertical: 16 },
});
