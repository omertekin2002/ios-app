import { useRouter, useTheme } from 'expo-router';
import { useCallback, useDeferredValue, useMemo, useRef, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from 'react-native';

import { FreshnessBanner } from '../../components/FreshnessBanner.tsx';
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
import { fundsFreshnessBannerOf } from '../../lib/funds-freshness.ts';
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

export default function FundsScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const { view, refresh, now } = useFunds();
  const { pinnedCodes } = usePins();
  const { fontScale, stacked } = useTextScale();
  const clearSize = scaledSize(CLEAR_SIZE, fontScale);
  const clearIconSize = {
    width: clearSize,
    height: clearSize,
    borderRadius: clearSize / 2,
    lineHeight: clearSize,
    fontSize: scaledSize(CLEAR_GLYPH_SIZE, fontScale),
  };
  const [pulling, setPulling] = useState(false);
  // Kept for this session only: the tab reopens on the full list by 1-year return after a relaunch.
  const [query, setQuery] = useState('');
  const [horizon, setHorizon] = useState<ReturnHorizon>(DEFAULT_HORIZON);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  // Typing stays responsive while the list catches up with the latest query.
  const deferredQuery = useDeferredValue(query);
  const list = useRef<FlatList<FundRowText>>(null);
  const snapshot = view.kind === 'list' ? view.snapshot : null;
  const rows = useMemo(
    () => (snapshot === null ? [] : fundRowsOf(snapshot, horizon, deferredQuery, filters)),
    [snapshot, horizon, deferredQuery, filters],
  );
  const pinnedRows = useMemo(
    () => (snapshot === null ? [] : pinnedRowsOf(snapshot, pinnedCodes, horizon)),
    [snapshot, pinnedCodes, horizon],
  );
  const umbrellas = useMemo(() => (snapshot === null ? [] : umbrellaOptionsOf(snapshot)), [snapshot]);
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

  const filtering = isFiltering(deferredQuery, filters);
  const controls = (
    <View style={styles.controls}>
      <FreshnessBanner banner={fundsFreshnessBannerOf(view.snapshot.fetchedAt, view.notice, now)} />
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
            onPress={() => setQuery('')}
            accessibilityRole="button"
            accessibilityLabel="Clear search"
            hitSlop={8}
            style={({ pressed }) => [styles.clear, pressed && styles.pressed]}
            testID="funds-search-clear">
            <Text
              style={[
                styles.clearIcon,
                clearIconSize,
                { color: colors.card, backgroundColor: PLACEHOLDER },
              ]}
              // Scaled above together with its circle, so the glyph stays centred in it.
              allowFontScaling={false}>
              ✕
            </Text>
          </Pressable>
        )}
      </View>
      <HorizonPicker tabs={horizonTabsOf(horizon)} onSelect={onSelectHorizon} />
      <FundFilters
        umbrellas={umbrellas}
        umbrella={filters.umbrella}
        allTypesLabel={allTypesLabelOf(view.snapshot)}
        risks={riskOptionsOf(filters)}
        onSelectUmbrella={onSelectUmbrella}
        onToggleRisk={onToggleRisk}
      />
    </View>
  );
  const head = fundsListHeadOf(filtering, rows.length, pinnedRows.length);
  const listHeader =
    head === 'count' ? (
      // aria-live on the web (and Android's live region); iOS hears the announcement above.
      <Text style={[styles.count, { color: colors.text }]} accessibilityLiveRegion="polite" testID="funds-count">
        {fundCountText(rows.length, view.snapshot.funds.length)}
      </Text>
    ) : head === 'pinned' ? (
      // Pins answer "how are my funds doing?"; hidden while a search or filter narrows the list.
      <PinnedFunds rows={pinnedRows} onPress={openFund} />
    ) : head === 'heading' ? (
      <SectionHeader title={FUNDS_HEADER} testID="funds-header" />
    ) : undefined;
  // At the accessibility text sizes the controls alone would fill the screen, so they scroll with
  // the list as part of its header.
  return (
    <View style={styles.screen}>
      {stacked ? null : controls}
      <FlatList
        ref={list}
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        data={rows}
        // About a tall phone screen and a half of rows on the first frame (the default is 10, less
        // than a Pro Max shows below the controls); the rest of the ~1,000 render as you scroll.
        initialNumToRender={INITIAL_ROWS}
        keyExtractor={(row) => row.code}
        renderItem={({ item }) => <FundRow row={item} onPress={openFund} />}
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={onPull} />}
        ListHeaderComponent={
          stacked ? (
            <>
              {controls}
              {listHeader}
            </>
          ) : (
            listHeader
          )
        }
        ListEmptyComponent={
          filtering ? (
            <View style={styles.emptyState}>
              <Text
                style={[styles.empty, { color: colors.text }]}
                accessibilityLiveRegion="polite"
                testID="funds-empty">
                {noMatchText(deferredQuery, filters)}
              </Text>
              {hasActiveFilters(filters) ? (
                <Pressable
                  onPress={() => setFilters(NO_FILTERS)}
                  accessibilityRole="button"
                  hitSlop={8}
                  style={({ pressed }) => pressed && styles.pressed}
                  testID="funds-clear-filters">
                  <Text style={[styles.action, { color: colors.primary }]}>Clear filters</Text>
                </Pressable>
              ) : null}
            </View>
          ) : undefined
        }
        ListFooterComponent={
          <Text style={[styles.caption, { color: colors.text }]} testID="funds-caption">
            Data from fund-returns (TEFAS), fetched {formatTimestamp(view.snapshot.fetchedAt)}.
          </Text>
        }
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
