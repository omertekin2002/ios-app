import { useTheme } from '../nav';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View, type ColorValue, type LayoutChangeEvent } from 'react-native';

import type {
  ChartGridLine,
  ChartSelectKeyEvent,
  ChartSpotLine,
  ChartStepEvent,
  ChartTouchPoint,
  ChartXLabel,
  ChartXY,
  ChartYLabel,
} from '../../modules/vade-native/src/index';
import { VadeChartView } from '../../modules/vade-native/src/index';
import { useTextScale } from '../hooks/useTextScale.ts';
import { keyAfterAction } from '../lib/chart-touch.ts';
import { CURVE_READOUT_HINT, CURVE_STEP_HINT } from '../lib/curve.ts';
import { readoutLinesOf, readoutMinHeight } from '../lib/text-scale.ts';
// Types only (erased when bundled): the web chart's props, so both builds take the same ones.
import type { ChartPoint, TermChartLayout, TermCurveChartProps } from './TermCurveChart.tsx';

export type { ChartPoint, TermChartLayout, TermCurveChartProps } from './TermCurveChart.tsx';

/** Height of the chart itself, at every text size; the width follows the screen. */
export const CHART_HEIGHT = 160;

/** The theme colours the native chart draws with, any opacity baked in. */
type NativeChartColors = {
  lineColor: ColorValue;
  gridColor: ColorValue;
  labelColor: ColorValue;
  spotColor: ColorValue;
  guideColor: ColorValue;
  dotStrokeColor: ColorValue;
};

/**
 * `color` at `alpha` opacity, for a theme colour written as `rgb(…)`, `rgba(…)` or `#rgb`/`#rrggbb`;
 * anything else (a platform colour) is returned as it is.
 */
export function withAlpha(color: ColorValue, alpha: number): ColorValue {
  if (typeof color !== 'string') return color;
  const value = color.trim();
  const rgb = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(value);
  if (rgb !== null) {
    const base = rgb[4] === undefined ? 1 : Number(rgb[4]);
    return `rgba(${rgb[1]}, ${rgb[2]}, ${rgb[3]}, ${round3(base * alpha)})`;
  }
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value);
  if (hex !== null) {
    const digits = hex[1].length === 3 ? [...hex[1]].map((digit) => digit + digit).join('') : hex[1];
    const r = parseInt(digits.slice(0, 2), 16);
    const g = parseInt(digits.slice(2, 4), 16);
    const b = parseInt(digits.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${round3(alpha)})`;
  }
  return color;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * The colours of the SVG charts on the web, for the native chart: the curve in the primary colour,
 * grid lines in the border colour, the labels at 70%, the dashed spot line at 60% and the guide at
 * 35% of the text colour, and the selected dot ringed in the background colour.
 */
export function nativeChartColorsOf(colors: {
  primary: ColorValue;
  border: ColorValue;
  text: ColorValue;
  background: ColorValue;
}): NativeChartColors {
  return {
    lineColor: colors.primary,
    gridColor: colors.border,
    labelColor: withAlpha(colors.text, 0.7),
    spotColor: withAlpha(colors.text, 0.6),
    guideColor: withAlpha(colors.text, 0.35),
    dotStrokeColor: colors.background,
  };
}

/**
 * A curve across maturities, shared by the board's yield curve and price curve, drawn on iOS by the
 * native Core Animation chart (`VadeChartView`) instead of SVG: the same layout, labels, colours,
 * read-out and VoiceOver behaviour as the web build's `TermCurveChart.tsx`.
 *
 * The native view follows a finger at display rate: it moves the guide line and the selected dot
 * itself and reports the picked contract only when it changes, so React re-renders once per contract,
 * not once per touch move. A mostly vertical drag is left to the board's list. VoiceOver reads the
 * chart as one adjustable element; a swipe up or down steps through the same selection.
 *
 * The first frame is laid out for the window's width less the side padding, so the chart is drawn
 * at once; its own layout corrects the width if the container is narrower.
 */
export function TermCurveChart<P extends ChartPoint>({
  title,
  testID,
  accessibilityLabel,
  enough,
  emptyText,
  layoutFor,
  readoutOf,
  resetKey,
  onOpen,
}: TermCurveChartProps<P>) {
  const { colors } = useTheme();
  const { fontScale, chartLabels: labels, windowWidth } = useTextScale();
  const [width, setWidth] = useState(() => Math.max(0, windowWidth - 40));
  const [selectedSymbol, setSelectedSymbol] = useState<string | null>(null);
  const [shownResetKey, setShownResetKey] = useState(resetKey);

  const layout = useMemo(() => layoutFor(width, labels), [layoutFor, width, labels]);
  // Enough lines for the hint and every point's read-out, so selecting one never moves the chart.
  const readoutHeight = useMemo(() => {
    const texts = [CURVE_READOUT_HINT, ...layout.points.map((point) => readoutOf(point).text)];
    return readoutMinHeight(fontScale, readoutLinesOf(texts, width, fontScale));
  }, [layout, readoutOf, width, fontScale]);

  // What the native view draws, rebuilt only with the layout.
  const drawing = useMemo(() => {
    const placed: ChartXY[] = layout.points.map((point) => ({ x: point.x, y: point.y }));
    const touchPoints: ChartTouchPoint[] = layout.points.map((point) => ({ key: point.symbol, x: point.x, y: point.y }));
    const gridLines: ChartGridLine[] = layout.yTicks.map((tick) => ({ y: tick.position }));
    const yLabels: ChartYLabel[] = layout.yLabels.map((label) => ({ y: label.y, text: label.text }));
    const xLabels: ChartXLabel[] = layout.xLabels.map((label, i) => ({
      x: label.x,
      text: label.text,
      align: layout.xLabels.length === 1 ? 'middle' : i === 0 ? 'start' : 'end',
    }));
    const spot = layout.spot ?? null;
    const spotLine: ChartSpotLine | null =
      spot === null ? null : { y: spot.y, label: spot.text, labelAbove: spot.labelAbove };
    return {
      segments: placed.length > 0 ? [placed] : [],
      dots: placed,
      touchPoints,
      gridLines,
      yLabels,
      xLabels,
      spotLine,
      keys: touchPoints.map((point) => point.key),
    };
  }, [layout]);
  const chartColors = useMemo(() => nativeChartColorsOf(colors), [colors]);

  // Switching market clears the selection; a refresh keeps it only while its contract is still on
  // the curve (adjusted while rendering, so the stale selection is never drawn).
  if (shownResetKey !== resetKey) {
    setShownResetKey(resetKey);
    setSelectedSymbol(null);
  } else if (selectedSymbol !== null && !layout.points.some((point) => point.symbol === selectedSymbol)) {
    setSelectedSymbol(null);
  }

  const selected =
    selectedSymbol === null ? null : (layout.points.find((point) => point.symbol === selectedSymbol) ?? null);

  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const measured = Math.round(event.nativeEvent.layout.width);
    setWidth((current) => (measured === current ? current : measured));
  }, []);

  // The native view has already drawn the pick; this only updates the read-out and VoiceOver's value.
  const onSelectKey = useCallback((event: ChartSelectKeyEvent) => setSelectedSymbol(event.nativeEvent.key), []);
  const { keys } = drawing;
  const onStep = useCallback(
    (event: ChartStepEvent) =>
      setSelectedSymbol((current) =>
        keyAfterAction(event.nativeEvent.direction === 1 ? 'increment' : 'decrement', keys, current),
      ),
    [keys],
  );

  if (!enough) {
    return (
      <View
        style={styles.container}
        accessible
        accessibilityRole="image"
        accessibilityLabel={accessibilityLabel}
        testID={testID}>
        <Text style={[styles.title, { color: colors.text }]} testID={`${testID}-title`}>
          {title}
        </Text>
        <Text style={[styles.empty, { color: colors.text }]} testID={`${testID}-empty`}>
          {emptyText}
        </Text>
      </View>
    );
  }

  const readout = selected === null ? null : readoutOf(selected);
  return (
    <View style={styles.container}>
      <Text style={[styles.title, { color: colors.text }]} accessibilityRole="header" testID={`${testID}-title`}>
        {title}
      </Text>
      <View style={[styles.readoutLine, { minHeight: readoutHeight }]}>
        {selected !== null && readout !== null ? (
          <Pressable
            onPress={() => onOpen(selected.symbol)}
            style={({ pressed }) => [styles.readoutButton, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel={readout.accessibilityLabel}
            accessibilityHint="Shows contract details"
            hitSlop={8}
            testID="curve-readout">
            <Text style={[styles.readout, { color: colors.primary }]}>{readout.text}</Text>
          </Pressable>
        ) : (
          <Text style={[styles.hint, { color: colors.text }]} testID="curve-readout-hint">
            {CURVE_READOUT_HINT}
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
            accessibilityLabel={accessibilityLabel}
            testID={testID}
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
            spotLine={drawing.spotLine}
            selectedKey={selected === null ? null : selected.symbol}
            lineColor={chartColors.lineColor}
            gridColor={chartColors.gridColor}
            labelColor={chartColors.labelColor}
            spotColor={chartColors.spotColor}
            guideColor={chartColors.guideColor}
            dotStrokeColor={chartColors.dotStrokeColor}
            labelFontSize={labels.size}
            lineWidth={2}
            dotRadius={3}
            selectedDotRadius={6}
            a11yLabel={accessibilityLabel}
            a11yHint={CURVE_STEP_HINT}
            a11yValue={readout === null ? null : readout.accessibilityLabel}
            adjustable
            chartTestID={testID}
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
  readoutButton: { maxWidth: '100%' },
  pressed: { opacity: 0.5 },
  readout: { fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'] },
  hint: { fontSize: 13, opacity: 0.5 },
  chart: { height: CHART_HEIGHT },
  empty: { fontSize: 13, opacity: 0.6, paddingVertical: 12 },
});
