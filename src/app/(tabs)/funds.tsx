import { useTheme } from 'expo-router';
import { useCallback, useDeferredValue, useMemo, useRef, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from 'react-native';

import { FundRow } from '../../components/FundRow.tsx';
import { HorizonPicker } from '../../components/HorizonPicker.tsx';
import { MarketLoading, MarketMessage } from '../../components/MarketStatus.tsx';
import { useFunds } from '../../hooks/useFunds.ts';
import { formatTimestamp } from '../../lib/format.ts';
import {
  DEFAULT_HORIZON,
  fundCountText,
  fundRowsOf,
  horizonTabsOf,
  isActiveQuery,
  noMatchText,
  type FundRow as FundRowText,
  type ReturnHorizon,
} from '../../lib/funds.ts';

/** iOS system gray, readable as placeholder text on light and dark backgrounds. */
const PLACEHOLDER = '#8E8E93';

const INITIAL_ROWS = 16;

export default function FundsScreen() {
  const { colors } = useTheme();
  const { view, refresh } = useFunds();
  const [pulling, setPulling] = useState(false);
  // Kept for this session only: the tab reopens on the full list by 1-year return after a relaunch.
  const [query, setQuery] = useState('');
  const [horizon, setHorizon] = useState<ReturnHorizon>(DEFAULT_HORIZON);
  // Typing stays responsive while the list catches up with the latest query.
  const deferredQuery = useDeferredValue(query);
  const list = useRef<FlatList<FundRowText>>(null);
  const snapshot = view.kind === 'list' ? view.snapshot : null;
  const rows = useMemo(
    () => (snapshot === null ? [] : fundRowsOf(snapshot, horizon, deferredQuery)),
    [snapshot, horizon, deferredQuery],
  );

  const onPull = useCallback(() => {
    setPulling(true);
    void refresh().then(() => setPulling(false));
  }, [refresh]);

  const onSelectHorizon = useCallback((key: ReturnHorizon) => {
    setHorizon(key);
    // A new ranking starts at its top.
    list.current?.scrollToOffset({ offset: 0, animated: false });
  }, []);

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

  const filtering = isActiveQuery(deferredQuery);
  return (
    <View style={styles.screen}>
      <View style={styles.controls}>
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
              <Text style={[styles.clearIcon, { color: colors.card, backgroundColor: PLACEHOLDER }]}>✕</Text>
            </Pressable>
          )}
        </View>
        <HorizonPicker tabs={horizonTabsOf(horizon)} onSelect={onSelectHorizon} />
      </View>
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
        renderItem={({ item }) => <FundRow row={item} />}
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={onPull} />}
        ListHeaderComponent={
          <>
            {view.notice === null ? null : (
              <Text style={[styles.notice, { color: colors.text }]} testID="funds-notice">
                {view.notice}
              </Text>
            )}
            {filtering && rows.length > 0 ? (
              <Text style={[styles.count, { color: colors.text }]} testID="funds-count">
                {fundCountText(rows.length, view.snapshot.funds.length)}
              </Text>
            ) : null}
          </>
        }
        ListEmptyComponent={
          filtering ? (
            <Text style={[styles.empty, { color: colors.text }]} testID="funds-empty">
              {noMatchText(deferredQuery)}
            </Text>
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
  controls: { paddingTop: 8, paddingBottom: 8 },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 20,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
  },
  input: { flex: 1, fontSize: 16, minHeight: 36, paddingVertical: 6 },
  clear: { marginLeft: 6 },
  clearIcon: {
    width: 18,
    height: 18,
    borderRadius: 9,
    overflow: 'hidden',
    fontSize: 11,
    lineHeight: 18,
    textAlign: 'center',
    fontWeight: '700',
  },
  pressed: { opacity: 0.6 },
  notice: { fontSize: 13, opacity: 0.8, paddingHorizontal: 20, paddingVertical: 8 },
  count: { fontSize: 13, opacity: 0.6, paddingHorizontal: 20, paddingVertical: 8 },
  empty: { fontSize: 15, opacity: 0.8, paddingHorizontal: 20, paddingVertical: 24, textAlign: 'center' },
  caption: { fontSize: 12, opacity: 0.6, paddingHorizontal: 20, paddingVertical: 16 },
});
