import { useRouter, useTheme } from '../../nav';
import { memo, useCallback, useMemo, useRef, useState, type RefObject } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { FundsFreshnessBanner } from '../../components/FreshnessBanner.tsx';
import { FundFilters } from '../../components/FundFilters.tsx';
// Extensionless, so iOS resolves `FundsList.native.tsx` (the native table) and the web the FlatList.
import { FundsList } from '../../components/FundsList';
import { HorizonPicker } from '../../components/HorizonPicker.tsx';
import { MarketLoading, MarketMessage } from '../../components/MarketStatus.tsx';
import { useFunds, type FundsSummary } from '../../hooks/useFunds.tsx';
import { usePins } from '../../hooks/usePins.tsx';
import { useTextScale } from '../../hooks/useTextScale.ts';
import {
  allTypesLabelOf,
  DEFAULT_HORIZON,
  foldForSearch,
  FUND_TYPE_GROUP,
  horizonTabsOf,
  NO_FILTERS,
  resultsAnnouncementOf,
  riskOptionsOf,
  toggleRisk,
  umbrellaOptionsOf,
  withUmbrella,
  type FundFilters as Filters,
  type ReturnHorizon,
  type UmbrellaOption,
} from '../../lib/funds.ts';
import { scaledSize } from '../../lib/text-scale.ts';

/** The search field's clear button and its glyph at the default text size; both grow with the text. */
const CLEAR_SIZE = 18;
const CLEAR_GLYPH_SIZE = 11;

/** iOS system gray, readable as placeholder text on light and dark backgrounds. */
const PLACEHOLDER = '#8E8E93';

const UMBRELLA_SUFFIX = ' Şemsiye Fonu';
const NO_UMBRELLAS: UmbrellaOption[] = [];

/** e.g. "1,078 funds": the whole list's size, as the snapshot's labels write it. */
function fundsText(count: number): string {
  return resultsAnnouncementOf(count, count, '', NO_FILTERS);
}

/**
 * The fund type chips from the native engine's per-umbrella counts: the same options, labels and
 * order as `umbrellaOptionsOf` builds from the parsed snapshot on the web.
 */
function summaryUmbrellaOptionsOf(summary: FundsSummary): UmbrellaOption[] {
  const options = summary.umbrellas.map(({ umbrella, count }) => ({
    umbrella,
    label:
      umbrella.endsWith(UMBRELLA_SUFFIX) && umbrella.length > UMBRELLA_SUFFIX.length
        ? umbrella.slice(0, -UMBRELLA_SUFFIX.length)
        : umbrella,
    accessibilityLabel: `${FUND_TYPE_GROUP}: ${umbrella}, ${fundsText(count)}`,
    count,
  }));
  const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return options.sort(
    (a, b) =>
      b.count - a.count ||
      compare(foldForSearch(a.label), foldForSearch(b.label)) ||
      compare(a.umbrella, b.umbrella),
  );
}

export default function FundsScreen() {
  const router = useRouter();
  const { view, refresh } = useFunds();
  const { pinnedCodes } = usePins();
  const { fontScale, stacked } = useTextScale();
  const [pulling, setPulling] = useState(false);
  // Kept for this session only: the tab reopens on the full list by 1-year return after a relaunch.
  const [query, setQuery] = useState('');
  // The query as last typed, for a search field mounted again (see `FundsSearchBar`).
  const typedQuery = useRef(query);
  const [horizon, setHorizon] = useState<ReturnHorizon>(DEFAULT_HORIZON);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  // Bumped to send the list back to its top.
  const [scrollToTopToken, setScrollToTopToken] = useState(0);

  // The parsed snapshot (web) or the native engine's summary (iOS).
  const snapshot = view.kind === 'list' ? view.snapshot : null;
  const summary = view.kind === 'native-list' ? view.summary : null;
  const notice = view.kind === 'list' || view.kind === 'native-list' ? view.notice : null;
  const fetchedAt = snapshot?.fetchedAt ?? summary?.fetchedAt ?? null;
  const umbrellas = useMemo(
    () =>
      snapshot !== null ? umbrellaOptionsOf(snapshot) : summary !== null ? summaryUmbrellaOptionsOf(summary) : NO_UMBRELLAS,
    [snapshot, summary],
  );
  const allTypesLabel = useMemo(
    () =>
      snapshot !== null
        ? allTypesLabelOf(snapshot)
        : summary !== null
          ? `${FUND_TYPE_GROUP}: All types, ${fundsText(summary.totalCount)}`
          : '',
    [snapshot, summary],
  );
  const horizonTabs = useMemo(() => horizonTabsOf(horizon), [horizon]);
  // Only the risk chips' own state: choosing a fund type doesn't rebuild them.
  const { risks } = filters;
  const riskOptions = useMemo(() => riskOptionsOf({ umbrella: null, risks }), [risks]);

  const onPull = useCallback(() => {
    setPulling(true);
    void refresh().then(() => setPulling(false));
  }, [refresh]);

  const retry = useCallback(() => void refresh(), [refresh]);

  // The list stays mounted under the detail screen, so back keeps its query, filters and scroll.
  const openFund = useCallback(
    (code: string) => router.push({ pathname: '/fund/[code]', params: { code } }),
    [router],
  );

  // A new ranking or a narrower list starts at its top.
  const scrollToTop = useCallback(() => setScrollToTopToken((token) => token + 1), []);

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

  const onChangeQuery = useCallback((text: string) => {
    typedQuery.current = text;
    setQuery(text);
  }, []);
  const clearFilters = useCallback(() => setFilters(NO_FILTERS), []);

  // Doesn't change as you type (the search field keeps its own text), so at the accessibility sizes,
  // where the controls scroll with the list, a letter typed doesn't rebuild the list's header.
  const controls = useMemo(
    () =>
      fetchedAt === null ? null : (
        <View style={styles.controls}>
          <FundsFreshnessBanner fetchedAt={fetchedAt} notice={notice} />
          <FundsSearchBar typedQuery={typedQuery} onChangeQuery={onChangeQuery} />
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
      onChangeQuery,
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

  if (view.kind === 'loading') return <MarketLoading label="Loading fund data" testID="funds-loading" />;

  if (view.kind === 'error') {
    return (
      <MarketMessage
        message={view.message}
        action="Try again"
        onAction={retry}
        testID="funds-error"
        actionTestID="funds-retry"
      />
    );
  }

  return (
    <FundsList
      view={view}
      query={query}
      horizon={horizon}
      filters={filters}
      pinnedCodes={pinnedCodes}
      refreshing={pulling}
      onRefresh={onPull}
      onOpenFund={openFund}
      onClearFilters={clearFilters}
      controls={controls}
      stacked={stacked}
      fontScale={fontScale}
      scrollToTopToken={scrollToTopToken}
    />
  );
}

type FundsSearchBarProps = {
  /** The screen's query as last typed: the field starts from it when it mounts. */
  typedQuery: RefObject<string>;
  onChangeQuery: (text: string) => void;
};

/**
 * The search field and its clear button. It keeps the text it shows itself, so typing re-renders
 * only this field (and the list), never the rest of the controls. It mounts again when the controls
 * move into or out of the list at the accessibility text sizes, and starts from the screen's query.
 */
const FundsSearchBar = memo(function FundsSearchBar({ typedQuery, onChangeQuery }: FundsSearchBarProps) {
  const { colors } = useTheme();
  const { fontScale } = useTextScale();
  const [text, setText] = useState(() => typedQuery.current);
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

  const onChangeText = useCallback(
    (next: string) => {
      setText(next);
      onChangeQuery(next);
    },
    [onChangeQuery],
  );
  const clear = useCallback(() => onChangeText(''), [onChangeText]);

  return (
    <View style={[styles.search, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <TextInput
        value={text}
        onChangeText={onChangeText}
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
      {text === '' ? null : (
        <Pressable
          onPress={clear}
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
  );
});

const styles = StyleSheet.create({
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
});
