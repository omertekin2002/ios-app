import { useRouter, useTheme } from '../../nav';
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ListRenderItem,
} from 'react-native';

import { VadeNative } from '../../../modules/vade-native/src/index';
import { FundsFreshnessBanner } from '../../components/FreshnessBanner.tsx';
import { FundFilters } from '../../components/FundFilters.tsx';
import { FundRow } from '../../components/FundRow.tsx';
import { HorizonPicker } from '../../components/HorizonPicker.tsx';
import { MarketLoading, MarketMessage } from '../../components/MarketStatus.tsx';
import { PinnedFunds } from '../../components/PinnedFunds.tsx';
import { SectionHeader } from '../../components/SectionHeader.tsx';
import { useFunds } from '../../hooks/useFunds.tsx';
import { useResultsAnnouncement } from '../../hooks/useResultsAnnouncement.ts';
import { usePins } from '../../hooks/usePins.tsx';
import { useTextScale } from '../../hooks/useTextScale.ts';
import { formatTimestamp } from '../../lib/format.ts';
import {
  allTypesLabelOf,
  DEFAULT_HORIZON,
  fundCountText,
  fundRowsOf,
  FUNDS_HEADER,
  fundsListHeadOf,
  hasActiveFilters,
  horizonTabsOf,
  isFiltering,
  NO_FILTERS,
  noMatchText,
  resultsAnnouncementOf,
  riskOptionsOf,
  toggleRisk,
  umbrellaOptionsOf,
  withUmbrella,
  type FundFilters as Filters,
  type FundRow as FundRowText,
  type ReturnHorizon,
} from '../../lib/funds.ts';
import { pinnedRowsOf } from '../../lib/pins.ts';
import { scaledSize } from '../../lib/text-scale.ts';

/** The search field's clear button and its glyph at the default text size; both grow with the text. */
const CLEAR_SIZE = 18;
const CLEAR_GLYPH_SIZE = 11;

/** iOS system gray, readable as placeholder text on light and dark backgrounds. */
const PLACEHOLDER = '#8E8E93';

const INITIAL_ROWS = 16;
/** Rows rendered per batch as the list scrolls, and how many screens of rows stay mounted. */
const MAX_TO_RENDER_PER_BATCH = 14;
const WINDOW_SIZE = 9;

const keyExtractor = (row: FundRowText) => row.code;

/** Whether `funds_ready` has been logged in this process: it measures the first list, so only once. */
let fundsReadyLogged = false;

/**
 * Logs, once per launch on iOS, how long after the process started the Funds tab first rendered
 * its rows, from the native engine's launch milestones. Nothing on the web.
 */
function logFundsReady(rowCount: number): void {
  if (fundsReadyLogged || VadeNative === null) return;
  fundsReadyLogged = true;
  try {
    const timings = VadeNative.getBootTimingsSync();
    const since = (start: number | undefined) => (start === undefined ? null : Math.round(timings.nowMs - start));
    const payload = JSON.stringify({
      rows: rowCount,
      sinceProcessStartMs: since(timings.processStartMs),
      sinceAppDelegateInitMs: since(timings.appDelegateInitMs),
      sinceDidFinishLaunchingMs: since(timings.didFinishLaunchingMs),
      sinceWarmBootEndMs: since(timings.warmBootEndMs),
      timings,
    });
    VadeNative.logPerf(`[VADE_PERF] funds_ready ${payload}`);
  } catch {
    // A timing read must never break the list.
  }
}

export default function FundsScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const { view, refresh } = useFunds();
  const { pinnedCodes } = usePins();
  const { fontScale, stacked } = useTextScale();
  const clearIconSize = useMemo(() => {
    const clearSize = scaledSize(CLEAR_SIZE, fontScale);
    return {
      width: clearSize,
      height: clearSize,
      borderRadius: clearSize / 2,
      lineHeight: clearSize,
      fontSize: scaledSize(CLEAR_GLYPH_SIZE, fontScale),
    };
  }, [fontScale]);
  const [pulling, setPulling] = useState(false);
  // Kept for this session only: the tab reopens on the full list by 1-year return after a relaunch.
  const [query, setQuery] = useState('');
  const [horizon, setHorizon] = useState<ReturnHorizon>(DEFAULT_HORIZON);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  // Typing stays responsive while the list catches up with the latest query.
  const deferredQuery = useDeferredValue(query);
  const list = useRef<FlatList<FundRowText>>(null);
  const snapshot = view.kind === 'list' ? view.snapshot : null;
  const notice = view.kind === 'list' ? view.notice : null;
  const rows = useMemo(
    () => (snapshot === null ? [] : fundRowsOf(snapshot, horizon, deferredQuery, filters)),
    [snapshot, horizon, deferredQuery, filters],
  );
  const pinnedRows = useMemo(
    () => (snapshot === null ? [] : pinnedRowsOf(snapshot, pinnedCodes, horizon)),
    [snapshot, pinnedCodes, horizon],
  );
  const umbrellas = useMemo(() => (snapshot === null ? [] : umbrellaOptionsOf(snapshot)), [snapshot]);
  const horizonTabs = useMemo(() => horizonTabsOf(horizon), [horizon]);
  const riskOptions = useMemo(() => riskOptionsOf(filters), [filters]);
  const allTypesLabel = useMemo(() => (snapshot === null ? '' : allTypesLabelOf(snapshot)), [snapshot]);
  // Spoken once the list settles after a change of query, filter or horizon, never per letter typed.
  useResultsAnnouncement(
    snapshot === null ? null : resultsAnnouncementOf(rows.length, snapshot.funds.length, deferredQuery, filters),
    [deferredQuery, filters, horizon],
  );

  const onPull = useCallback(() => {
    setPulling(true);
    void refresh().then(() => setPulling(false));
  }, [refresh]);

  // The list stays mounted under the detail screen, so back keeps its query, filters and scroll.
  const openFund = useCallback(
    (code: string) => router.push({ pathname: '/fund/[code]', params: { code } }),
    [router],
  );

  // A new ranking or a narrower list starts at its top.
  const scrollToTop = useCallback(() => list.current?.scrollToOffset({ offset: 0, animated: false }), []);

  const onSelectHorizon = useCallback(
    (key: ReturnHorizon) => {
      setHorizon(key);
      scrollToTop();
    },
    [scrollToTop],
  );

  const onSelectUmbrella = useCallback(
    (umbrella: string | null) => {
      setFilters((current) => withUmbrella(current, umbrella));
      scrollToTop();
    },
    [scrollToTop],
  );

  const onToggleRisk = useCallback(
    (risk: number) => {
      setFilters((current) => toggleRisk(current, risk));
      scrollToTop();
    },
    [scrollToTop],
  );

  const clearQuery = useCallback(() => setQuery(''), []);
  const clearFilters = useCallback(() => setFilters(NO_FILTERS), []);

  const renderItem = useCallback<ListRenderItem<FundRowText>>(
    ({ item }) => <FundRow row={item} onPress={openFund} />,
    [openFund],
  );

  const refreshControl = useMemo(
    () => <RefreshControl refreshing={pulling} onRefresh={onPull} />,
    [pulling, onPull],
  );

  const fetchedAt = snapshot?.fetchedAt ?? null;
  const controls = useMemo(
    () =>
      fetchedAt === null ? null : (
        <View style={styles.controls}>
          <FundsFreshnessBanner fetchedAt={fetchedAt} notice={notice} />
          <View style={[styles.search, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Search by code or name"
              placeholderTextColor={PLACEHOLDER}
              accessibilityLabel="Search funds by code or name"
              autoCorrect={false}
              autoCapitalize="none"
              spellCheck={false}
              returnKeyType="search"
              clearButtonMode="never"
              style={[styles.input, { color: colors.text }]}
              testID="funds-search"
            />
            {query === '' ? null : (
              <Pressable
                onPress={clearQuery}
                accessibilityRole="button"
                accessibilityLabel="Clear search"
                hitSlop={8}
                style={({ pressed }) => [styles.clear, pressed && styles.pressed]}
                testID="funds-search-clear">
                <Text
                  style={[styles.clearIcon, clearIconSize, { color: colors.card, backgroundColor: PLACEHOLDER }]}
                  // Scaled above together with its circle, so the glyph stays centred in it.
                  allowFontScaling={false}>
                  ✕
                </Text>
              </Pressable>
            )}
          </View>
          <HorizonPicker tabs={horizonTabs} onSelect={onSelectHorizon} />
          <FundFilters
            umbrellas={umbrellas}
            umbrella={filters.umbrella}
            allTypesLabel={allTypesLabel}
            risks={riskOptions}
            onSelectUmbrella={onSelectUmbrella}
            onToggleRisk={onToggleRisk}
          />
        </View>
      ),
    [
      fetchedAt,
      notice,
      colors,
      query,
      clearQuery,
      clearIconSize,
      horizonTabs,
      onSelectHorizon,
      umbrellas,
      filters.umbrella,
      allTypesLabel,
      riskOptions,
      onSelectUmbrella,
      onToggleRisk,
    ],
  );

  const filtering = isFiltering(deferredQuery, filters);
  const head = fundsListHeadOf(filtering, rows.length, pinnedRows.length);
  const totalFunds = snapshot?.funds.length ?? 0;
  const listHead = useMemo(
    () =>
      head === 'count' ? (
        // aria-live on the web (and Android's live region); iOS hears the announcement above.
        <Text style={[styles.count, { color: colors.text }]} accessibilityLiveRegion="polite" testID="funds-count">
          {fundCountText(rows.length, totalFunds)}
        </Text>
      ) : head === 'pinned' ? (
        // Pins answer "how are my funds doing?"; hidden while a search or filter narrows the list.
        <PinnedFunds rows={pinnedRows} onPress={openFund} />
      ) : head === 'heading' ? (
        <SectionHeader title={FUNDS_HEADER} testID="funds-header" />
      ) : undefined,
    [head, colors.text, rows.length, totalFunds, pinnedRows, openFund],
  );
  // At the accessibility text sizes the controls alone would fill the screen, so they scroll with
  // the list as part of its header.
  const listHeader = useMemo(
    () =>
      stacked ? (
        <>
          {controls}
          {listHead}
        </>
      ) : (
        listHead
      ),
    [stacked, controls, listHead],
  );

  const listEmpty = useMemo(
    () =>
      filtering ? (
        <View style={styles.emptyState}>
          <Text style={[styles.empty, { color: colors.text }]} accessibilityLiveRegion="polite" testID="funds-empty">
            {noMatchText(deferredQuery, filters)}
          </Text>
          {hasActiveFilters(filters) ? (
            <Pressable
              onPress={clearFilters}
              accessibilityRole="button"
              hitSlop={8}
              style={({ pressed }) => pressed && styles.pressed}
              testID="funds-clear-filters">
              <Text style={[styles.action, { color: colors.primary }]}>Clear filters</Text>
            </Pressable>
          ) : null}
        </View>
      ) : undefined,
    [filtering, colors.text, colors.primary, deferredQuery, filters, clearFilters],
  );

  const listFooter = useMemo(
    () =>
      fetchedAt === null ? undefined : (
        <Text style={[styles.caption, { color: colors.text }]} testID="funds-caption">
          Data from fund-returns (TEFAS), fetched {formatTimestamp(fetchedAt)}.
        </Text>
      ),
    [fetchedAt, colors.text],
  );

  // The first frame with fund rows on screen (iOS only; logged once).
  const rowCount = rows.length;
  useEffect(() => {
    if (rowCount > 0) logFundsReady(rowCount);
  }, [rowCount]);

  if (view.kind === 'loading') return <MarketLoading label="Loading fund data" testID="funds-loading" />;

  if (view.kind === 'error') {
    return (
      <MarketMessage
        message={view.message}
        action="Try again"
        onAction={() => void refresh()}
        testID="funds-error"
        actionTestID="funds-retry"
      />
    );
  }

  return (
    <View style={styles.screen}>
      {stacked ? null : controls}
      <FlatList
        ref={list}
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        data={rows}
        strictMode
        // About a tall phone screen and a half of rows on the first frame (the default is 10, less
        // than a Pro Max shows below the controls); the rest of the ~1,000 render as you scroll.
        initialNumToRender={INITIAL_ROWS}
        maxToRenderPerBatch={MAX_TO_RENDER_PER_BATCH}
        windowSize={WINDOW_SIZE}
        keyExtractor={keyExtractor}
        renderItem={renderItem}
        refreshControl={refreshControl}
        ListHeaderComponent={listHeader}
        ListEmptyComponent={listEmpty}
        ListFooterComponent={listFooter}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  controls: { paddingBottom: 8 },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 20,
    marginTop: 8,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
  },
  input: { flex: 1, fontSize: 16, minHeight: 36, paddingVertical: 6 },
  clear: { marginLeft: 6 },
  // Its size, rounding and font size follow the text size (CLEAR_SIZE, CLEAR_GLYPH_SIZE).
  clearIcon: {
    overflow: 'hidden',
    textAlign: 'center',
    fontWeight: '700',
  },
  pressed: { opacity: 0.6 },
  count: { fontSize: 13, opacity: 0.6, paddingHorizontal: 20, paddingVertical: 8 },
  emptyState: { alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingVertical: 24 },
  empty: { fontSize: 15, opacity: 0.8, textAlign: 'center' },
  action: { fontSize: 15, fontWeight: '600' },
  caption: { fontSize: 12, opacity: 0.6, paddingHorizontal: 20, paddingVertical: 16 },
});
