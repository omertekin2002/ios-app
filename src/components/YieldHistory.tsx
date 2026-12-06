import { useTheme } from 'expo-router';
import { useMemo, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';

import { useContractHistory } from '../hooks/useContractHistory.tsx';
import { useTextScale } from '../hooks/useTextScale.ts';
import {
  contractHistorySeries,
  hasEnoughCloses,
  HISTORY_LOADING,
  HISTORY_UNAVAILABLE,
  NOT_ENOUGH_CLOSES,
  widestYieldLabel,
  YIELD_HISTORY_HEADING,
  yieldHistoryAccessibilityLabel,
  yieldHistoryCaption,
  yieldHistoryLayout,
  type ContractHistorySeries,
} from '../lib/contract-history.ts';
import { chartLeftPadding } from '../lib/text-scale.ts';
import { LineChartSvg } from './LineChartSvg.tsx';
import { SectionHeader } from './SectionHeader.tsx';

/** Height of the chart itself, at every text size, as on a fund's price chart; the width follows the screen. */
const CHART_HEIGHT = 160;

type Props = {
  /** The market key, e.g. `USDTRY`: its archive is loaded when this section first shows. */
  market: string;
  /** The contract's published symbol, e.g. `USDTRYZ2026`. */
  symbol: string;
};

/**
 * The contract detail screen's "Yield history" section: a chart of the contract's published annual
 * yield at each archived close from futuresyield's history archive, with a caption. It loads on its
 * own (a spinner, or "History unavailable." with "Try again", stay inside the section), so the rest of
 * the screen never waits for it. The chart is one static image for VoiceOver, read by its summary.
 */
export function YieldHistory({ market, symbol }: Props) {
  const { colors } = useTheme();
  const { view, refresh } = useContractHistory(market);
  const history = view.kind === 'ready' ? view.history : null;
  const savedCopy = view.kind === 'ready' && view.savedCopy;
  const series = useMemo(() => (history === null ? null : contractHistorySeries(history, symbol)), [history, symbol]);
  const caption = useMemo(
    () => (history === null || series === null ? [] : yieldHistoryCaption(history, series, savedCopy)),
    [history, series, savedCopy],
  );

  let body: ReactNode;
  if (view.kind === 'loading') {
    body = (
      <View style={styles.state} testID="history-loading">
        <ActivityIndicator accessibilityLabel={HISTORY_LOADING} />
      </View>
    );
  } else if (view.kind === 'unavailable') {
    body = (
      <View style={styles.state} testID="history-unavailable">
        <Text style={[styles.message, { color: colors.text }]}>{HISTORY_UNAVAILABLE}</Text>
        <Pressable
          onPress={() => void refresh()}
          accessibilityRole="button"
          style={({ pressed }) => [styles.retry, pressed && styles.pressed]}
          testID="history-retry">
          <Text style={[styles.retryText, { color: colors.primary }]}>Try again</Text>
        </Pressable>
      </View>
    );
  } else if (series !== null) {
    body = <HistoryChart series={series} caption={caption} />;
  }

  return (
    <View testID="yield-history">
      <SectionHeader title={YIELD_HISTORY_HEADING} testID="detail-heading-history" />
      {body}
    </View>
  );
}

function HistoryChart({
  series,
  caption,
}: {
  series: ContractHistorySeries;
  caption: readonly string[];
}) {
  const { colors } = useTheme();
  const { chartLabels: labels } = useTextScale();
  const [width, setWidth] = useState(0);
  const enough = hasEnoughCloses(series);
  const label = useMemo(() => yieldHistoryAccessibilityLabel(series), [series]);
  const layout = useMemo(
    () =>
      yieldHistoryLayout(series, {
        width,
        height: CHART_HEIGHT,
        padding: {
          top: 10,
          right: 10,
          bottom: labels.bottomPadding,
          left: chartLeftPadding(widestYieldLabel(series), labels, 40),
        },
        labelGap: labels.gap,
      }),
    [series, width, labels],
  );

  const onLayout = (event: LayoutChangeEvent) => {
    const measured = Math.round(event.nativeEvent.layout.width);
    if (measured !== width) setWidth(measured);
  };

  return (
    <View style={styles.container}>
      {enough ? (
        <View
          style={styles.chart}
          onLayout={onLayout}
          accessible
          accessibilityRole="image"
          accessibilityLabel={label}
          testID="history-chart">
          {width > 0 ? (
            <LineChartSvg layout={layout} width={width} height={CHART_HEIGHT} labels={labels} testIDPrefix="history-chart" />
          ) : null}
        </View>
      ) : (
        <Text style={[styles.message, { color: colors.text }]} testID="history-not-enough">
          {NOT_ENOUGH_CLOSES}
        </Text>
      )}
      {caption.map((line, index) => (
        <Text key={index} style={[styles.caption, { color: colors.text }]} testID="history-caption">
          {line}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { paddingHorizontal: 20, paddingBottom: 4 },
  chart: { height: CHART_HEIGHT },
  state: { paddingHorizontal: 20, paddingVertical: 12, alignItems: 'flex-start', gap: 8 },
  message: { fontSize: 15, opacity: 0.7, paddingVertical: 4 },
  retry: { paddingVertical: 4 },
  retryText: { fontSize: 15, fontWeight: '600' },
  pressed: { opacity: 0.6 },
  caption: { fontSize: 12, opacity: 0.6, paddingTop: 4 },
});
