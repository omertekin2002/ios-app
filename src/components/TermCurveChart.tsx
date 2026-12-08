import { useTheme } from '../nav';
import { memo, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View, type ColorValue, type LayoutChangeEvent } from 'react-native';
import Svg, { Circle, Line, Path, Text as SvgText } from 'react-native-svg';

import { chartAdjustableProps, useChartTouch } from '../hooks/useChartTouch.ts';
import { useTextScale } from '../hooks/useTextScale.ts';
import { nearestPointAt } from '../lib/chart-touch.ts';
import { CURVE_READOUT_HINT, CURVE_STEP_HINT, type XLabel, type YLabel } from '../lib/curve.ts';
import type { SpotLine } from '../lib/price-curve.ts';
import type { PlotArea, Tick } from '../lib/scale.ts';
import { readoutLinesOf, readoutMinHeight, type ChartLabels } from '../lib/text-scale.ts';

/** Height of the chart itself, at every text size; the width follows the screen. */
export const CHART_HEIGHT = 160;

/** A contract placed on the chart. */
export type ChartPoint = { symbol: string; x: number; y: number };

/** What the chart draws: the yield curve's or the price curve's layout. */
export type TermChartLayout<P extends ChartPoint> = {
  points: P[];
  path: string;
  yTicks: Tick[];
  yLabels: YLabel[];
  xLabels: XLabel[];
  plot: PlotArea;
  /** A dashed reference line (the price curve's spot); absent or `null` for none. */
  spot?: SpotLine | null;
};

export type TermCurveChartProps<P extends ChartPoint> = {
  /** Shown above the read-out line, e.g. "Implied annual yield". */
  title: string;
  /** The chart's test ID; its parts use it as a prefix (`yield-curve-svg`, `yield-curve-point`, …). */
  testID: string;
  /** The one sentence VoiceOver reads for the chart (its label, once it can be stepped through). */
  accessibilityLabel: string;
  /** Whether there are enough points (two) to draw; otherwise `emptyText` is shown. */
  enough: boolean;
  emptyText: string;
  /** Lays the chart out for a measured width, with room for labels drawn as `labels` says. */
  layoutFor: (width: number, labels: ChartLabels) => TermChartLayout<P>;
  /** The read-out line for a selected point; VoiceOver reads its `accessibilityLabel` as the chart's value. */
  readoutOf: (point: P) => { text: string; accessibilityLabel: string };
  /** Changing it (another market) clears the selection. */
  resetKey: string;
  /** Opens the selected contract; the read-out calls it. */
  onOpen: (symbol: string) => void;
};

/**
 * A curve across maturities, shared by the board's yield curve and price curve: one dot per
 * contract by days to maturity, grid lines, the lowest and highest value and the first and last
 * maturity as labels, and an optional dashed reference line.
 *
 * VoiceOver reads the chart as one adjustable element: its one-sentence summary, then the selected
 * contract's read-out as the value. Swiping up or down steps to the next or previous contract,
 * through the same selection a touch makes. Without enough points it is a static image.
 *
 * It follows the text size: the labels grow with it up to a cap (the chart's height never changes),
 * and the read-out line wraps, reserving room for its longest text so a selection never moves the
 * chart.
 *
 * Touching the chart selects the nearest contract (a horizontal drag scrubs along the curve), and a
 * read-out line above the chart shows its published values; tapping the read-out opens the
 * contract. A mostly vertical drag is left to the board's list, so it still scrolls and pulls to
 * refresh.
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
  // The chart spans the window less the container's side padding, so the first frame already draws
  // it; its own layout refines the width if the container is narrower.
  const [width, setWidth] = useState(() => Math.max(0, windowWidth - 40));
  const [selectedSymbol, setSelectedSymbol] = useState<string | null>(null);
  const [shownResetKey, setShownResetKey] = useState(resetKey);

  const layout = useMemo(() => layoutFor(width, labels), [layoutFor, width, labels]);
  // Enough lines for the hint and every point's read-out, so selecting one never moves the chart.
  const readoutHeight = useMemo(() => {
    const texts = [CURVE_READOUT_HINT, ...layout.points.map((point) => readoutOf(point).text)];
    return readoutMinHeight(fontScale, readoutLinesOf(texts, width, fontScale));
  }, [layout, readoutOf, width, fontScale]);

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

  const onLayout = (event: LayoutChangeEvent) => {
    const measured = Math.round(event.nativeEvent.layout.width);
    if (measured !== width) setWidth(measured);
  };

  // Touches select by symbol: tap, scrub, or a vertical drag left to the board's list.
  const touchHandlers = useChartTouch({
    keyAt: (x) => nearestPointAt(layout, x)?.symbol ?? null,
    selectedKey: selectedSymbol,
    onSelect: setSelectedSymbol,
  });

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
  // One adjustable element: a VoiceOver swipe up or down steps through the same selection as touch.
  const adjustable = chartAdjustableProps({
    label: accessibilityLabel,
    hint: CURVE_STEP_HINT,
    keys: layout.points.map((point) => point.symbol),
    valueText: readout?.accessibilityLabel ?? null,
    updateSelection: setSelectedSymbol,
  });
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
      <View style={styles.chart} onLayout={onLayout} {...adjustable} testID={testID}>
        {width > 0 ? (
          <>
            <StaticCurve
              width={width}
              layout={layout}
              labelSize={labels.size}
              lineColor={colors.primary}
              gridColor={colors.border}
              textColor={colors.text}
              testID={testID}
            />
            {/* Only the selection redraws while a finger scrubs: a guide line and a larger dot. */}
            <View style={StyleSheet.absoluteFill} pointerEvents="none">
              <Svg width={width} height={CHART_HEIGHT} pointerEvents="none">
                {selected !== null ? (
                  <>
                    <Line
                      x1={selected.x}
                      x2={selected.x}
                      y1={layout.plot.top}
                      y2={layout.plot.top + layout.plot.height}
                      stroke={colors.text}
                      strokeOpacity={0.35}
                      strokeWidth={1}
                      testID={`${testID}-guide`}
                    />
                    <Circle
                      cx={selected.x}
                      cy={selected.y}
                      r={6}
                      fill={colors.primary}
                      stroke={colors.background}
                      strokeWidth={2}
                      testID={`${testID}-selected`}
                    />
                  </>
                ) : null}
              </Svg>
            </View>
          </>
        ) : null}
        {/* Takes every touch on the chart, so locations are always relative to the chart's box. */}
        <View style={StyleSheet.absoluteFill} {...touchHandlers} testID={`${testID}-touch`} />
      </View>
    </View>
  );
}

type StaticCurveProps = {
  width: number;
  layout: TermChartLayout<ChartPoint>;
  labelSize: number;
  lineColor: ColorValue;
  gridColor: ColorValue;
  textColor: ColorValue;
  testID: string;
};

/**
 * Everything on the chart but the selection: grid lines, the dashed reference line, the curve, its
 * dots and the labels. Memoized, so selecting or scrubbing redraws only the overlay above it.
 */
const StaticCurve = memo(function StaticCurve({
  width,
  layout,
  labelSize,
  lineColor,
  gridColor,
  textColor,
  testID,
}: StaticCurveProps) {
  const spot = layout.spot ?? null;
  return (
    <Svg width={width} height={CHART_HEIGHT} testID={`${testID}-svg`}>
      {layout.yTicks.map((tick) => (
        <Line
          key={`grid-${tick.value}`}
          x1={layout.plot.left}
          x2={layout.plot.left + layout.plot.width}
          y1={tick.position}
          y2={tick.position}
          stroke={gridColor}
          strokeWidth={1}
        />
      ))}
      {spot !== null ? (
        <>
          <Line
            x1={layout.plot.left}
            x2={layout.plot.left + layout.plot.width}
            y1={spot.y}
            y2={spot.y}
            stroke={textColor}
            strokeOpacity={0.6}
            strokeWidth={1}
            strokeDasharray="4 3"
            testID={`${testID}-spot`}
          />
          <SvgText
            x={layout.plot.left + layout.plot.width}
            y={spot.labelAbove ? spot.y - 4 : spot.y + labelSize + 2}
            fontSize={labelSize}
            fill={textColor}
            fillOpacity={0.7}
            textAnchor="end"
            testID={`${testID}-spot-label`}>
            {spot.text}
          </SvgText>
        </>
      ) : null}
      <Path
        d={layout.path}
        fill="none"
        stroke={lineColor}
        strokeWidth={2}
        strokeLinejoin="round"
        strokeLinecap="round"
        testID={`${testID}-line`}
      />
      {layout.points.map((point) => (
        <Circle key={point.symbol} cx={point.x} cy={point.y} r={3} fill={lineColor} testID={`${testID}-point`} />
      ))}
      {layout.yLabels.map((label) => (
        <SvgText
          key={`y-${label.value}`}
          x={layout.plot.left - 8}
          y={label.y + labelSize * 0.35}
          fontSize={labelSize}
          fill={textColor}
          fillOpacity={0.7}
          textAnchor="end">
          {label.text}
        </SvgText>
      ))}
      {layout.xLabels.map((label, i) => (
        <SvgText
          key={`x-${label.value}`}
          x={label.x}
          y={CHART_HEIGHT - 6}
          fontSize={labelSize}
          fill={textColor}
          fillOpacity={0.7}
          textAnchor={layout.xLabels.length === 1 ? 'middle' : i === 0 ? 'start' : 'end'}>
          {label.text}
        </SvgText>
      ))}
    </Svg>
  );
});

const styles = StyleSheet.create({
  container: { paddingHorizontal: 20, paddingBottom: 12 },
  title: { fontSize: 13, fontWeight: '600', opacity: 0.6, marginBottom: 4 },
  // Its minHeight follows the text size: 20 at the default size.
  readoutLine: { justifyContent: 'center', alignItems: 'flex-start' },
  readoutButton: { maxWidth: '100%' },
  pressed: { opacity: 0.5 },
  readout: { fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'] },
  hint: { fontSize: 13, opacity: 0.5 },
  chart: { height: CHART_HEIGHT, userSelect: 'none' },
  empty: { fontSize: 13, opacity: 0.6, paddingVertical: 12 },
});
