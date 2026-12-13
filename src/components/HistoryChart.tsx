import { useTheme } from '../nav';
import { useMemo, useState } from 'react';
import { StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';

import { chartAdjustableProps, useChartTouch } from '../hooks/useChartTouch.ts';
import { useTextScale } from '../hooks/useTextScale.ts';
import { nearestPointAt } from '../lib/chart-touch.ts';
import {
  hasEnoughCloses,
  HISTORY_READOUT_HINT,
  HISTORY_STEP_HINT,
  historyAccessibilityLabel,
  historyLayout,
  historyReadoutOf,
  NOT_ENOUGH_CLOSES,
  selectableCloses,
  widestHistoryLabel,
  type ContractHistorySeries,
  type HistoryMeasure,
} from '../lib/contract-history.ts';
import { chartLeftPadding, readoutLinesOf, readoutMinHeight } from '../lib/text-scale.ts';
import { LineChartSvg } from './LineChartSvg.tsx';

/** Height of the chart itself, at every text size, as on a fund's price chart; the width follows the screen. */
const CHART_HEIGHT = 160;

export type HistoryChartProps = {
  /** Identifies what is charted (the contract and its Yield/Price view, or the spot): changing it clears the selection. */
  resetKey: string;
  series: ContractHistorySeries;
  measure: HistoryMeasure;
  caption: readonly string[];
};

/**
 * A "History" section's chart (a contract's, or a market's spot), then its caption; "Not enough
 * archived closes yet." in place of the chart with fewer than two published values.
 *
 * The chart reads one close at a time, as a fund's price chart does: a tap selects the nearest close
 * with a published value (a horizontal drag scrubs along the line), tapping the selected close again
 * clears it, and a read-out line above the chart shows its session date and value. VoiceOver reads
 * the chart as one adjustable element: its summary, then the selected close's read-out as the value,
 * and a swipe up or down steps to the next or previous published close. A mostly vertical drag is
 * left to the screen, so it still scrolls and pulls to refresh. A new `resetKey` starts with nothing
 * selected.
 *
 * On iOS Metro resolves `HistoryChart.native.tsx` (drawn by `VadeChartView` instead of SVG).
 */
export function HistoryChart({ resetKey, ...props }: HistoryChartProps) {
  return <Chart key={resetKey} {...props} />;
}

function Chart({
  series,
  measure,
  caption,
}: Omit<HistoryChartProps, 'resetKey'>) {
  const { colors } = useTheme();
  const { fontScale, chartLabels: labels, windowWidth } = useTextScale();
  // The chart spans the window less the container's side padding, so the first frame already draws it.
  const [width, setWidth] = useState(() => Math.max(0, windowWidth - 40));
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const enough = useMemo(() => hasEnoughCloses(series), [series]);
  const label = useMemo(() => historyAccessibilityLabel(series, measure), [series, measure]);
  const layout = useMemo(
    () =>
      historyLayout(series, measure, {
        width,
        height: CHART_HEIGHT,
        padding: {
          top: 10,
          right: 10,
          bottom: labels.bottomPadding,
          left: chartLeftPadding(widestHistoryLabel(series, measure), labels, 40),
        },
        labelGap: labels.gap,
      }),
    [series, measure, width, labels],
  );
  const keys = useMemo(() => selectableCloses(layout), [layout]);
  // Enough lines for the hint and every close's read-out, so selecting one never moves the chart.
  const readoutHeight = useMemo(() => {
    const texts = [HISTORY_READOUT_HINT, ...layout.points.map((point) => historyReadoutOf(point, measure).text)];
    return readoutMinHeight(fontScale, readoutLinesOf(texts, width, fontScale));
  }, [layout, measure, width, fontScale]);

  // A refresh (pull to refresh, or the archive arriving after the saved copy) keeps the selection
  // only while its date still has a published value in this view and the chart is still drawn
  // (adjusted while rendering, so a stale selection is never drawn).
  if (selectedDate !== null && (!enough || !keys.includes(selectedDate))) {
    setSelectedDate(null);
  }

  const selected =
    selectedDate === null ? null : (layout.points.find((point) => point.date === selectedDate) ?? null);
  const readout = selected === null ? null : historyReadoutOf(selected, measure);

  // Touches select by date: tap, scrub, or a vertical drag left to the screen.
  const touchHandlers = useChartTouch({
    keyAt: (x) => nearestPointAt(layout, x)?.date ?? null,
    selectedKey: selectedDate,
    onSelect: setSelectedDate,
  });

  // One adjustable element: a VoiceOver swipe up or down steps through the same selection as touch.
  const adjustable = chartAdjustableProps({
    label,
    hint: HISTORY_STEP_HINT,
    keys,
    valueText: readout?.accessibilityLabel ?? null,
    updateSelection: setSelectedDate,
  });

  const onLayout = (event: LayoutChangeEvent) => {
    const measured = Math.round(event.nativeEvent.layout.width);
    if (measured !== width) setWidth(measured);
  };

  return (
    <View style={styles.container}>
      {enough ? (
        <>
          <View style={[styles.readoutLine, { minHeight: readoutHeight }]}>
            {readout !== null ? (
              <Text
                style={[styles.readout, { color: colors.text }]}
                accessibilityLabel={readout.accessibilityLabel}
                testID="history-readout">
                {readout.text}
              </Text>
            ) : (
              <Text style={[styles.hint, { color: colors.text }]} testID="history-readout-hint">
                {HISTORY_READOUT_HINT}
              </Text>
            )}
          </View>
          <View style={styles.chart} onLayout={onLayout} {...adjustable} testID="history-chart">
            {width > 0 ? (
              <LineChartSvg
                layout={layout}
                width={width}
                height={CHART_HEIGHT}
                labels={labels}
                selected={selected}
                testIDPrefix="history-chart"
              />
            ) : null}
            {/* Takes every touch on the chart, so locations are always relative to the chart's box. */}
            <View style={StyleSheet.absoluteFill} {...touchHandlers} testID="history-chart-touch" />
          </View>
        </>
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
  // Its minHeight follows the text size: 20 at the default size.
  readoutLine: { justifyContent: 'center', alignItems: 'flex-start' },
  readout: { fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'] },
  hint: { fontSize: 13, opacity: 0.5 },
  chart: { height: CHART_HEIGHT, userSelect: 'none' },
  message: { fontSize: 15, opacity: 0.7, paddingVertical: 4 },
  caption: { fontSize: 12, opacity: 0.6, paddingTop: 4 },
});
