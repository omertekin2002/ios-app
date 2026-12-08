import { useTheme } from '../nav';
import { memo, useCallback, useMemo, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';

import { VadeFundsListView, VadeNative } from '../../modules/vade-native/src/index';
import { useResultsAnnouncement } from '../hooks/useResultsAnnouncement.ts';
import { formatTimestamp } from '../lib/format.ts';
import { resultsAnnouncementOf } from '../lib/funds.ts';
import { numberSeparators } from '../lib/separators.ts';
import { NEGATIVE, POSITIVE } from './colors.ts';
// The JavaScript list, for a build without the native engine (where the funds view is the parsed
// snapshot). Metro's inline requires load it, and `FlatList` with it, only if it ever renders.
import { FundsList as SnapshotFundsList, type FundsListProps, type ReadyFundsView } from './FundsList.tsx';

type NativeFundsListView = NonNullable<typeof VadeFundsListView>;
type PressFundEvent = { nativeEvent: { code: string } };
type ResultsChangeEvent = { nativeEvent: { shown: number; total: number } };
type Results = { shown: number; total: number };

/** Whether `funds_ready` has been logged in this process: it measures the first list, so only once. */
let fundsReadyLogged = false;

/**
 * Logs, once per launch, how long after the process started the Funds tab first showed its rows,
 * from the native engine's launch milestones.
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

/**
 * The Funds tab's list on iOS: a native table (`VadeFundsListView`) over the engine's own copy of
 * the funds, which sorts, searches and filters them itself, so no fund row, no list of rows and no
 * query result ever crosses into JavaScript. It takes the same props as the web's `FundsList.tsx`
 * and draws the same Pinned section, count or heading, rows, no-match text and caption.
 *
 * At the accessibility text sizes (`stacked`) the controls scroll with the list: they stay React
 * views, mounted as the native view's one child, which it shows as the table's header at the
 * height measured here (`headerHeight`). The native view keeps its place in the tree either way, so
 * a change of text size never rebuilds the table.
 */
export const FundsList = memo(function FundsList(props: FundsListProps) {
  const { view } = props;
  if (view.kind === 'native-list' && VadeFundsListView !== null) {
    return <NativeFundsList {...props} view={view} ListView={VadeFundsListView} />;
  }
  return <SnapshotFundsList {...props} />;
});

type NativeFundsListProps = FundsListProps & {
  view: Extract<ReadyFundsView, { kind: 'native-list' }>;
  ListView: NativeFundsListView;
};

function NativeFundsList({
  view,
  ListView,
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
  fontScale,
  scrollToTopToken,
}: NativeFundsListProps) {
  const { colors } = useTheme();
  const { summary } = view;
  const separators = numberSeparators();
  // What the native list shows after the last change, as it reports it.
  const [results, setResults] = useState<Results | null>(null);
  const [headerHeight, setHeaderHeight] = useState(0);

  // Spoken once the list settles after a change of query, filter or horizon, never per letter typed.
  // The native list reports its count within a frame, well before the announcement's wait ends.
  useResultsAnnouncement(
    results === null ? null : resultsAnnouncementOf(results.shown, results.total, query, filters),
    [query, filters, horizon],
  );

  const onResultsChange = useCallback((event: ResultsChangeEvent) => {
    const { shown, total } = event.nativeEvent;
    setResults((current) =>
      current !== null && current.shown === shown && current.total === total ? current : { shown, total },
    );
    // The first time fund rows are on screen (logged once per launch).
    if (shown > 0) logFundsReady(shown);
  }, []);

  const onPressFund = useCallback((event: PressFundEvent) => onOpenFund(event.nativeEvent.code), [onOpenFund]);

  const onHeaderLayout = useCallback((event: LayoutChangeEvent) => {
    const height = event.nativeEvent.layout.height;
    setHeaderHeight((current) => (current === height ? current : height));
  }, []);

  const { fetchedAt } = summary;
  const footerText = useMemo(() => `Data from fund-returns (TEFAS), fetched ${formatTimestamp(fetchedAt)}.`, [fetchedAt]);

  return (
    <View style={styles.screen}>
      {stacked ? null : controls}
      <ListView
        style={styles.list}
        dataRevision={summary.revision}
        query={query}
        horizon={horizon}
        umbrella={filters.umbrella}
        // Never changed by the view; the native props are typed as plain arrays.
        risks={filters.risks as number[]}
        pinnedCodes={pinnedCodes as string[]}
        refreshing={refreshing}
        footerText={footerText}
        fontScale={fontScale}
        stacked={stacked}
        textColor={colors.text}
        borderColor={colors.border}
        primaryColor={colors.primary}
        positiveColor={POSITIVE}
        negativeColor={NEGATIVE}
        decimalSeparator={separators.decimal}
        groupingSeparator={separators.grouping}
        headerHeight={stacked ? headerHeight : 0}
        scrollToTopToken={scrollToTopToken}
        onPressFund={onPressFund}
        onRefresh={onRefresh}
        onClearFilters={onClearFilters}
        onResultsChange={onResultsChange}>
        {stacked ? (
          // Not flattened away, so the native view has one view to show as its header.
          <View collapsable={false} onLayout={onHeaderLayout}>
            {controls}
          </View>
        ) : null}
      </ListView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  list: { flex: 1 },
});
