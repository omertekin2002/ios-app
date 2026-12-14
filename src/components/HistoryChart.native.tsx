import { useTheme } from '../nav';
import { memo, useCallback, useLayoutEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View, type ColorValue, type LayoutChangeEvent } from 'react-native';

import type { ChartSelectKeyEvent } from '../../modules/vade-native/src/index';
import { useTextScale } from '../hooks/useTextScale.ts';
import {
  hasEnoughCloses,
  HISTORY_READOUT_HINT,
  HISTORY_STEP_HINT,
  historyAccessibilityLabel,
  historyLayout,
  historyReadoutOf,
  NOT_ENOUGH_CLOSES,
  widestHistoryLabel,
  type ContractHistorySeries,
  type HistoryMeasure,
} from '../lib/contract-history.ts';
import { chartLeftPadding, readoutLinesOf, readoutMinHeight } from '../lib/text-scale.ts';
import {
  axisLabelsOf,
  ChartCanvas,
  nativeChartColorsOf,
  packXY,
  useChartSelection,
  useSelectedIndex,
  type ChartReadoutText,
  type ChartSelection,
  type NativeChartDrawing,
} from './TermCurveChart.native.tsx';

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
 * A "History" section's chart on iOS (a contract's, or a market's spot), drawn by the native Core
 * Animation chart (`VadeChartView`) instead of SVG: the same layout, labels, colours, read-out and
 * VoiceOver behaviour as the web build's `HistoryChart.tsx`, then the caption.
 *
 * The native view follows a finger at display rate, steps through the closes with a published value
 * for VoiceOver itself, and reports the picked close only when it changes: only the read-out line
 * re-renders for it, and the chart view gets no props. A new `resetKey` (another contract, the other
 * Yield/Price view) clears the selection in place without tearing down the view.
 */
export const HistoryChart = memo(function HistoryChart({ resetKey, series, measure, caption }: HistoryChartProps) {
  const { colors } = useTheme();
  const { fontScale, chartLabels: labels, windowWidth } = useTextScale();
  // The window less the container's side padding, so the first frame already draws the chart.
  const [width, setWidth] = useState(() => Math.max(0, windowWidth - 40));
  const selection = useChartSelection();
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
  // Each placed close's read-out, in chart order.
  const readouts = useMemo<ChartReadoutText[]>(
    () => layout.points.map((point) => historyReadoutOf(point, measure)),
    [layout, measure],
  );
  // Enough lines for the hint and every close's read-out, so selecting one never moves the chart.
  const readoutHeight = useMemo(() => {
    const texts = [HISTORY_READOUT_HINT, ...readouts.map((readout) => readout.text)];
    return readoutMinHeight(fontScale, readoutLinesOf(texts, width, fontScale));
  }, [readouts, width, fontScale]);

  // Clear the JS selection whenever what is charted changes, so switching
  // Yield -> Price -> Yield never revives the old readout after the native chart cleared it.
  useLayoutEffect(() => {
    selection.select(resetKey, null);
  }, [selection, resetKey]);

  // If a refresh leaves too few closes to chart, clear any selection so a later refresh starts clean.
  useLayoutEffect(() => {
    if (!enough) selection.select(resetKey, null);
  }, [enough, selection, resetKey]);

  // What the native view draws, rebuilt only with the layout. A missing close (a gap in the series'
  // index) starts a new run, so no line crosses it; only isolated points get a dot.
  const drawing = useMemo<NativeChartDrawing>(() => {
    const { points } = layout;
    const segmentCounts: number[] = [];
    let run = 0;
    for (let i = 0; i < points.length; i++) {
      const previous = points[i - 1];
      if (previous !== undefined && previous.index !== points[i]!.index - 1) {
        segmentCounts.push(run);
        run = 0;
      }
      run++;
    }
    if (run > 0) segmentCounts.push(run);
    const placed = packXY(points);
    return {
      segmentXY: placed,
      segmentCounts,
      dotXY: packXY(layout.isolated),
      touchXY: placed,
      touchKeys: points.map((point) => point.date),
      a11yValues: readouts.map((readout) => readout.accessibilityLabel),
      ...axisLabelsOf(layout),
      spotLine: undefined,
    };
  }, [layout, readouts]);
  const chartColors = useMemo(() => nativeChartColorsOf(colors), [colors]);

  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const measured = Math.round(event.nativeEvent.layout.width);
    setWidth((current) => (measured === current ? current : measured));
  }, []);

  const onSelectKey = useCallback(
    (event: ChartSelectKeyEvent) => selection.select(resetKey, event.nativeEvent.key),
    [selection, resetKey],
  );

  return (
    <View style={styles.container}>
      {enough ? (
        <>
          <HistoryReadout
            selection={selection}
            resetKey={resetKey}
            keys={drawing.touchKeys}
            readouts={readouts}
            minHeight={readoutHeight}
            textColor={colors.text}
          />
          <View style={styles.chart} onLayout={onLayout}>
            <ChartCanvas
              width={width}
              height={CHART_HEIGHT}
              plotLeft={layout.plot.left}
              plotRight={layout.plot.left + layout.plot.width}
              plotTop={layout.plot.top}
              plotBottom={layout.plot.top + layout.plot.height}
              drawing={drawing}
              colors={chartColors}
              labelFontSize={labels.size}
              dotRadius={2.5}
              a11yLabel={label}
              a11yHint={HISTORY_STEP_HINT}
              testID="history-chart"
              resetKey={resetKey}
              onSelectKey={onSelectKey}
            />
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
});

type HistoryReadoutProps = {
  selection: ChartSelection;
  resetKey: string;
  /** Each placed close's session date, in chart order. */
  keys: readonly string[];
  readouts: readonly ChartReadoutText[];
  minHeight: number;
  textColor: ColorValue;
};

/**
 * The read-out line above the chart: the selected close's date and value, or a hint before a
 * selection. The only part of the chart a scrub re-renders.
 */
const HistoryReadout = memo(function HistoryReadout({
  selection,
  resetKey,
  keys,
  readouts,
  minHeight,
  textColor,
}: HistoryReadoutProps) {
  const positions = useMemo(() => new Map(keys.map((key, index) => [key, index])), [keys]);
  const indexOf = useCallback((key: string) => positions.get(key) ?? -1, [positions]);
  const index = useSelectedIndex(selection, resetKey, indexOf);
  const readout = index < 0 ? null : (readouts[index] ?? null);
  const lineStyle = useMemo(() => [styles.readoutLine, { minHeight }], [minHeight]);
  return (
    <View style={lineStyle}>
      {readout !== null ? (
        <Text
          style={[styles.readout, { color: textColor }]}
          accessibilityLabel={readout.accessibilityLabel}
          testID="history-readout">
          {readout.text}
        </Text>
      ) : (
        <Text style={[styles.hint, { color: textColor }]} testID="history-readout-hint">
          {HISTORY_READOUT_HINT}
        </Text>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  container: { paddingHorizontal: 20, paddingBottom: 4 },
  // Its minHeight follows the text size: 20 at the default size.
  readoutLine: { justifyContent: 'center', alignItems: 'flex-start' },
  readout: { fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'] },
  hint: { fontSize: 13, opacity: 0.5 },
  chart: { height: CHART_HEIGHT },
  message: { fontSize: 15, opacity: 0.7, paddingVertical: 4 },
  caption: { fontSize: 12, opacity: 0.6, paddingTop: 4 },
});
