import { useTheme } from '../nav';
import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';

import type {
  ChartGridLine,
  ChartSelectKeyEvent,
  ChartStepEvent,
  ChartTouchPoint,
  ChartXLabel,
  ChartXY,
  ChartYLabel,
} from '../../modules/vade-native/src/index';
import { VadeChartView } from '../../modules/vade-native/src/index';
import type { PricePoint } from '../data/funds/schema.ts';
import { useTextScale } from '../hooks/useTextScale.ts';
import { keyAfterAction } from '../lib/chart-touch.ts';
import {
  hasEnoughPrices,
  NOT_ENOUGH_PRICES,
  PRICE_READOUT_HINT,
  PRICE_STEP_HINT,
  priceChartAccessibilityLabel,
  priceChartLayout,
  priceReadoutOf,
  widestPriceLabel,
  type PlacedPrice,
} from '../lib/price-chart.ts';
import { chartLeftPadding, readoutLinesOf, readoutMinHeight, type ChartLabels } from '../lib/text-scale.ts';
import { nativeChartColorsOf } from './TermCurveChart.native.tsx';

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

/**
 * The line's runs, as the web chart's path draws them: a missing price (a gap in the series' index)
 * starts a new run, so no line crosses it.
 */
function segmentsOf(points: readonly PlacedPrice[]): ChartXY[][] {
  const segments: ChartXY[][] = [];
  let run: ChartXY[] = [];
  points.forEach((point, i) => {
    const previous = points[i - 1];
    if (previous === undefined || previous.index !== point.index - 1) {
      if (run.length > 0) segments.push(run);
      run = [];
    }
    run.push({ x: point.x, y: point.y });
  });
  if (run.length > 0) segments.push(run);
  return segments;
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
 * The native view follows a finger at display rate and reports the picked day only when it changes;
 * a mostly vertical drag is left to the detail screen. VoiceOver reads the chart as one adjustable
 * element, stepping through the days with a published price. Without enough prices it is a static
 * image.
 */
export function PriceChart({ series, fundCode }: Props) {
  const { colors } = useTheme();
  const { fontScale, chartLabels: labels, windowWidth } = useTextScale();
  // The window less the container's side padding, so the first frame already draws the chart.
  const [width, setWidth] = useState(() => Math.max(0, windowWidth - 40));
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [shownFundCode, setShownFundCode] = useState(fundCode);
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
  // Enough lines for the hint and every day's read-out, so selecting one never moves the chart.
  const readoutHeight = useMemo(() => {
    const texts = [PRICE_READOUT_HINT, ...layout.points.map((point) => priceReadoutOf(point).text)];
    return readoutMinHeight(fontScale, readoutLinesOf(texts, width, fontScale));
  }, [layout, width, fontScale]);

  // What the native view draws, rebuilt only with the layout.
  const drawing = useMemo(() => {
    const touchPoints: ChartTouchPoint[] = layout.points.map((point) => ({ key: point.date, x: point.x, y: point.y }));
    const gridLines: ChartGridLine[] = layout.yTicks.map((tick) => ({ y: tick.position }));
    const yLabels: ChartYLabel[] = layout.yLabels.map((priceLabel) => ({ y: priceLabel.y, text: priceLabel.text }));
    const xLabels: ChartXLabel[] = layout.xLabels.map((dateLabel, i) => ({
      x: dateLabel.x,
      text: dateLabel.text,
      align: layout.xLabels.length === 1 ? 'middle' : i === 0 ? 'start' : 'end',
    }));
    return {
      segments: segmentsOf(layout.points),
      // Only the prices the line alone wouldn't show.
      dots: layout.isolated.map((point) => ({ x: point.x, y: point.y })),
      touchPoints,
      gridLines,
      yLabels,
      xLabels,
      keys: touchPoints.map((point) => point.key),
    };
  }, [layout]);
  const chartColors = useMemo(() => nativeChartColorsOf(colors), [colors]);

  // Another fund starts unselected; a refresh keeps the selection only while its date still has a
  // published price and the chart is still drawn (adjusted while rendering, so the stale selection is never drawn).
  if (shownFundCode !== fundCode) {
    setShownFundCode(fundCode);
    setSelectedDate(null);
  } else if (selectedDate !== null && (!enough || !layout.points.some((point) => point.date === selectedDate))) {
    setSelectedDate(null);
  }

  const selected =
    selectedDate === null ? null : (layout.points.find((point) => point.date === selectedDate) ?? null);

  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const measured = Math.round(event.nativeEvent.layout.width);
    setWidth((current) => (measured === current ? current : measured));
  }, []);

  // The native view has already drawn the pick; this only updates the read-out and VoiceOver's value.
  const onSelectKey = useCallback((event: ChartSelectKeyEvent) => setSelectedDate(event.nativeEvent.key), []);
  const { keys } = drawing;
  const onStep = useCallback(
    (event: ChartStepEvent) =>
      setSelectedDate((current) =>
        keyAfterAction(event.nativeEvent.direction === 1 ? 'increment' : 'decrement', keys, current),
      ),
    [keys],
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

  const readout = selected === null ? null : priceReadoutOf(selected);
  return (
    <View style={styles.container}>
      <Text style={[styles.title, { color: colors.text }]} accessibilityRole="header" testID="price-chart-title">
        Price history
      </Text>
      <View style={[styles.readoutLine, { minHeight: readoutHeight }]}>
        {readout !== null ? (
          <Text
            style={[styles.readout, { color: colors.text }]}
            accessibilityLabel={readout.accessibilityLabel}
            testID="price-readout">
            {readout.text}
          </Text>
        ) : (
          <Text style={[styles.hint, { color: colors.text }]} testID="price-readout-hint">
            {PRICE_READOUT_HINT}
          </Text>
        )}
      </View>
      <View style={styles.chart} onLayout={onLayout}>
        {VadeChartView === null ? (
          // A build without the native module: the chart's summary, still one element for VoiceOver.
          <View
            style={StyleSheet.absoluteFill}
            accessible
            accessibilityRole="image"
            accessibilityLabel={label}
            testID="price-chart"
          />
        ) : (
          <VadeChartView
            style={StyleSheet.absoluteFill}
            chartWidth={width}
            chartHeight={CHART_HEIGHT}
            plotLeft={layout.plot.left}
            plotRight={layout.plot.left + layout.plot.width}
            plotTop={layout.plot.top}
            plotBottom={layout.plot.top + layout.plot.height}
            segments={drawing.segments}
            dots={drawing.dots}
            touchPoints={drawing.touchPoints}
            gridLines={drawing.gridLines}
            yLabels={drawing.yLabels}
            xLabels={drawing.xLabels}
            spotLine={null}
            selectedKey={selected === null ? null : selected.date}
            lineColor={chartColors.lineColor}
            gridColor={chartColors.gridColor}
            labelColor={chartColors.labelColor}
            spotColor={chartColors.spotColor}
            guideColor={chartColors.guideColor}
            dotStrokeColor={chartColors.dotStrokeColor}
            labelFontSize={labels.size}
            lineWidth={2}
            dotRadius={2.5}
            selectedDotRadius={6}
            a11yLabel={label}
            a11yHint={PRICE_STEP_HINT}
            a11yValue={readout === null ? null : readout.accessibilityLabel}
            adjustable
            chartTestID="price-chart"
            onSelectKey={onSelectKey}
            onStep={onStep}
          />
        )}
      </View>
    </View>
  );
}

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
