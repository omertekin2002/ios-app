import { useTheme } from '../nav';
import { memo, useCallback, useDeferredValue, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View, type ListRenderItem } from 'react-native';

import type { FundsView } from '../hooks/useFunds.tsx';
import { useResultsAnnouncement } from '../hooks/useResultsAnnouncement.ts';
import { formatTimestamp } from '../lib/format.ts';
import {
  fundCountText,
  fundRowsOf,
  FUNDS_HEADER,
  fundsListHeadOf,
  hasActiveFilters,
  isFiltering,
  noMatchText,
  resultsAnnouncementOf,
  type FundFilters,
  type FundRow as FundRowText,
  type ReturnHorizon,
} from '../lib/funds.ts';
import { pinnedRowsOf } from '../lib/pins.ts';
import { FundRow } from './FundRow.tsx';
import { PinnedFunds } from './PinnedFunds.tsx';
import { SectionHeader } from './SectionHeader.tsx';

/** The funds view with a list to show: the parsed snapshot (web) or the native engine's summary (iOS). */
export type ReadyFundsView = Extract<FundsView, { kind: 'list' } | { kind: 'native-list' }>;

/**
 * What the Funds tab gives its list, the same on both platforms (`FundsList.native.tsx` takes these
 * too): the data, what narrows and orders it, and the controls above it.
 */
export type FundsListProps = {
  view: ReadyFundsView;
  /** The search field's text, as typed. */
  query: string;
  horizon: ReturnHorizon;
  filters: FundFilters;
  pinnedCodes: readonly string[];
  /** A pull to refresh is running. */
  refreshing: boolean;
  onRefresh: () => void;
  onOpenFund: (code: string) => void;
  /** The empty state's "Clear filters" (it keeps the query). */
  onClearFilters: () => void;
  /** The freshness banner, search field, horizon picker and filters. */
  controls: ReactNode;
  /** At the accessibility text sizes the controls scroll with the list. */
  stacked: boolean;
  fontScale: number;
  /** Each change scrolls the list to its top (a new horizon or filter: a new ranking). */
  scrollToTopToken: number;
};

const INITIAL_ROWS = 16;
/** Rows rendered per batch as the list scrolls, and how many screens of rows stay mounted. */
const MAX_TO_RENDER_PER_BATCH = 14;
const WINDOW_SIZE = 9;

const keyExtractor = (row: FundRowText) => row.code;

/**
 * The Funds tab's list on the web (and on iOS in a build without the native engine): the rows
 * built in JavaScript from the parsed snapshot, in a `FlatList`, with the Pinned section, the count
 * or heading above them, the no-match text and the data caption. iOS with the engine draws the list
 * natively instead (`FundsList.native.tsx`).
 */
export const FundsList = memo(function FundsList(props: FundsListProps) {
  const { view } = props;
  return view.kind === 'list' ? <SnapshotFundsList {...props} view={view} /> : null;
});

type SnapshotFundsListProps = FundsListProps & { view: Extract<FundsView, { kind: 'list' }> };

function SnapshotFundsList({
  view,
  query,
  horizon,
  filters,
  pinnedCodes,
  refreshing,
  onRefresh,
  onOpenFund,
  onClearFilters,
  controls,
  stacked,
  scrollToTopToken,
}: SnapshotFundsListProps) {
  const { colors } = useTheme();
  const { snapshot } = view;
  // Typing stays responsive while the list catches up with the latest query.
  const deferredQuery = useDeferredValue(query);
  const list = useRef<FlatList<FundRowText>>(null);
  const rows = useMemo(
    () => fundRowsOf(snapshot, horizon, deferredQuery, filters),
    [snapshot, horizon, deferredQuery, filters],
  );
  const pinnedRows = useMemo(() => pinnedRowsOf(snapshot, pinnedCodes, horizon), [snapshot, pinnedCodes, horizon]);
  // Spoken once the list settles after a change of query, filter or horizon, never per letter typed.
  useResultsAnnouncement(
    resultsAnnouncementOf(rows.length, snapshot.funds.length, deferredQuery, filters),
    [deferredQuery, filters, horizon],
  );

  // A new ranking or a narrower list starts at its top (before it paints).
  const shownToken = useRef(scrollToTopToken);
  useLayoutEffect(() => {
    if (shownToken.current === scrollToTopToken) return;
    shownToken.current = scrollToTopToken;
    list.current?.scrollToOffset({ offset: 0, animated: false });
  }, [scrollToTopToken]);

  const renderItem = useCallback<ListRenderItem<FundRowText>>(
    ({ item }) => <FundRow row={item} onPress={onOpenFund} />,
    [onOpenFund],
  );

  const refreshControl = useMemo(
    () => <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />,
    [refreshing, onRefresh],
  );

  const filtering = isFiltering(deferredQuery, filters);
  const head = fundsListHeadOf(filtering, rows.length, pinnedRows.length);
  const totalFunds = snapshot.funds.length;
  const listHead = useMemo(
    () =>
      head === 'count' ? (
        // aria-live on the web (and Android's live region); iOS hears the announcement above.
        <Text style={[styles.count, { color: colors.text }]} accessibilityLiveRegion="polite" testID="funds-count">
          {fundCountText(rows.length, totalFunds)}
        </Text>
      ) : head === 'pinned' ? (
        // Pins answer "how are my funds doing?"; hidden while a search or filter narrows the list.
        <PinnedFunds rows={pinnedRows} onPress={onOpenFund} />
      ) : head === 'heading' ? (
        <SectionHeader title={FUNDS_HEADER} testID="funds-header" />
      ) : undefined,
    [head, colors.text, rows.length, totalFunds, pinnedRows, onOpenFund],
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
              onPress={onClearFilters}
              accessibilityRole="button"
              hitSlop={8}
              style={({ pressed }) => pressed && styles.pressed}
              testID="funds-clear-filters">
              <Text style={[styles.action, { color: colors.primary }]}>Clear filters</Text>
            </Pressable>
          ) : null}
        </View>
      ) : undefined,
    [filtering, colors.text, colors.primary, deferredQuery, filters, onClearFilters],
  );

  const { fetchedAt } = snapshot;
  const listFooter = useMemo(
    () => (
      <Text style={[styles.caption, { color: colors.text }]} testID="funds-caption">
        Data from fund-returns (TEFAS), fetched {formatTimestamp(fetchedAt)}.
      </Text>
    ),
    [fetchedAt, colors.text],
  );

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
  pressed: { opacity: 0.6 },
  count: { fontSize: 13, opacity: 0.6, paddingHorizontal: 20, paddingVertical: 8 },
  emptyState: { alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingVertical: 24 },
  empty: { fontSize: 15, opacity: 0.8, textAlign: 'center' },
  action: { fontSize: 15, fontWeight: '600' },
  caption: { fontSize: 12, opacity: 0.6, paddingHorizontal: 20, paddingVertical: 16 },
});
