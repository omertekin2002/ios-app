import { useTheme } from '../nav';
import { memo, useCallback, useMemo, useState } from 'react';
import { StyleSheet, Text, View, type ColorValue, type LayoutChangeEvent } from 'react-native';

import type { ChartSelectKeyEvent } from '../../modules/vade-native/src/index';
import type { PricePoint } from '../data/funds/schema.ts';
import { useTextScale } from '../hooks/useTextScale.ts';
import {
  hasEnoughPrices,
  NOT_ENOUGH_PRICES,
  PRICE_READOUT_HINT,
  PRICE_STEP_HINT,
  priceChartAccessibilityLabel,
  priceChartLayout,
  priceReadoutOf,
  widestPriceLabel,
} from '../lib/price-chart.ts';
import {
  chartLeftPadding,
  readoutLinesOf,
  readoutMinHeight,
  type ChartLabels,
} from '../lib/text-scale.ts';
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

/** Height of the chart itself, at every text size; the width follows the screen. */
const CHART_HEIGHT = 160;

/**
 * Room for the lowest/highest price labels on the left (at least 40) and the date labels
 * underneath, both as large as the labels are drawn.
 */
function paddingFor(series: readonly PricePoint[], labels: ChartLabels) {
  return {
    top: 10,
    right: 10,
    bottom: labels.bottomPadding,
    left: chartLeftPadding(widestPriceLabel(series), labels, 40),
  };
}

type Props = {
  series: readonly PricePoint[];
  /** Which fund the series belongs to: showing another fund clears the selection. */
  fundCode: string;
};

/**
 * A fund's published daily prices as a line, drawn on iOS by the native Core Animation chart
 * (`VadeChartView`) instead of SVG: the same layout, labels, colours, read-out and VoiceOver
 * behaviour as the web build's `PriceChart.tsx`. The line is lifted where a price is missing, and a
 * price with no published neighbour gets a small dot, as on the web.
 *
 * The native view follows a finger at display rate, steps through the days with a published price
 * for VoiceOver itself, and reports the picked day only when it changes: only the read-out line
 * re-renders for it, and the chart view gets no props. A mostly vertical drag is left to the detail
 * screen. Without enough prices it is a static image.
 *
 * Memoized: a pin toggle or a pull to refresh on the detail screen doesn't re-render it.
 */
export const PriceChart = memo(function PriceChart({ series, fundCode }: Props) {
  const { colors } = useTheme();
  const { fontScale, chartLabels: labels, windowWidth } = useTextScale();
  // The window less the container's side padding, so the first frame already draws the chart.
  const [width, setWidth] = useState(() => Math.max(0, windowWidth - 40));
  const selection = useChartSelection();
  const enough = useMemo(() => hasEnoughPrices(series), [series]);
  const label = useMemo(() => priceChartAccessibilityLabel(series), [series]);
  const layout = useMemo(
    () =>
      priceChartLayout(series, {
        width,
        height: CHART_HEIGHT,
        padding: paddingFor(series, labels),
        labelGap: labels.gap,
      }),
    [series, width, labels],
  );
  // Each day's read-out, by its place in the series: formatted once per series, not per width.
  const seriesReadouts = useMemo(
    () => series.map((point) => (point.price === null ? null : priceReadoutOf({ date: point.date, price: point.price }))),
    [series],
  );
  // The read-outs of the days the chart places, in its order.
  const readouts = useMemo<ChartReadoutText[]>(
    () => layout.points.map((point) => seriesReadouts[point.index] ?? priceReadoutOf(point)),
    [layout, seriesReadouts],
  );
  // Enough lines for the hint and every day's read-out, so selecting one never moves the chart. At
  // the usual sizes `readoutLinesOf` settles on one line from the texts' lengths alone.
  const readoutHeight = useMemo(() => {
    const texts = [PRICE_READOUT_HINT, ...readouts.map((readout) => readout.text)];
    return readoutMinHeight(fontScale, readoutLinesOf(texts, width, fontScale));
  }, [readouts, width, fontScale]);

  // What the native view draws, rebuilt only with the layout. A missing price (a gap in the series'
  // index) starts a new run, so no line crosses it; only the prices the line alone wouldn't show get a dot.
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
    // Every point in order: the runs one after another, and the points a touch can pick.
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

  // The native view has already drawn the pick; this only updates the read-out line. Another fund
  // (`fundCode`) starts unselected.
  const onSelectKey = useCallback(
    (event: ChartSelectKeyEvent) => selection.select(fundCode, event.nativeEvent.key),
    [selection, fundCode],
  );

  if (!enough) {
    return (
      <View style={styles.container} accessible accessibilityRole="image" accessibilityLabel={label} testID="price-chart">
        <Text style={[styles.title, { color: colors.text }]} testID="price-chart-title">
          Price history
        </Text>
        <Text style={[styles.empty, { color: colors.text }]} testID="price-chart-empty">
          {NOT_ENOUGH_PRICES}
        </Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <Text style={[styles.title, { color: colors.text }]} accessibilityRole="header" testID="price-chart-title">
        Price history
      </Text>
      <PriceReadout
        selection={selection}
        resetKey={fundCode}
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
          a11yHint={PRICE_STEP_HINT}
          testID="price-chart"
          resetKey={fundCode}
          onSelectKey={onSelectKey}
        />
      </View>
    </View>
  );
});

type PriceReadoutProps = {
  selection: ChartSelection;
  resetKey: string;
  /** Each placed day's date, in the chart's order. */
  keys: readonly string[];
  readouts: readonly ChartReadoutText[];
  minHeight: number;
  textColor: ColorValue;
};

/**
 * The read-out line above the chart: the selected day's date and price, or a hint before a
 * selection. The only part of the chart a scrub re-renders.
 */
const PriceReadout = memo(function PriceReadout({
  selection,
  resetKey,
  keys,
  readouts,
  minHeight,
  textColor,
}: PriceReadoutProps) {
  // About 130 days: looked up by date rather than walked on every pick.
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
          testID="price-readout">
          {readout.text}
        </Text>
      ) : (
        <Text style={[styles.hint, { color: textColor }]} testID="price-readout-hint">
          {PRICE_READOUT_HINT}
        </Text>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  container: { paddingHorizontal: 20, paddingBottom: 12 },
  title: { fontSize: 13, fontWeight: '600', opacity: 0.6, marginBottom: 4 },
  // Its minHeight follows the text size: 20 at the default size.
  readoutLine: { justifyContent: 'center', alignItems: 'flex-start' },
  readout: { fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'] },
  hint: { fontSize: 13, opacity: 0.5 },
  chart: { height: CHART_HEIGHT },
  empty: { fontSize: 13, opacity: 0.6, paddingVertical: 12 },
});
