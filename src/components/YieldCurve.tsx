import { useTheme } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import Svg, { Circle, Line, Path, Text as SvgText } from 'react-native-svg';

import type { Market } from '../data/market/schema.ts';
import { useChartTouch } from '../hooks/useChartTouch.ts';
import {
  CURVE_READOUT_HINT,
  curveAccessibilityLabel,
  curveLayout,
  curvePointsOf,
  curveReadoutOf,
  nearestPointAt,
} from '../lib/curve.ts';

/** Height of the chart itself; the width follows the screen. */
const CHART_HEIGHT = 160;
/** Room for the min/max yield labels on the left and the maturity labels underneath. */
const PADDING = { top: 10, right: 10, bottom: 24, left: 56 };
const LABEL_SIZE = 11;
/** The read-out line's fixed height, so the chart never moves when a contract is selected. */
const READOUT_HEIGHT = 20;

export const NOT_ENOUGH_POINTS = 'Not enough contracts with a yield to draw a curve.';

type Props = {
  market: Market;
  /** Opens a contract's detail screen; the read-out calls it for the selected contract. */
  onOpenContract: (marketKey: string, symbol: string) => void;
};

/**
 * The selected market's implied annual yield curve: one dot per available contract with a
 * published yield, by days to maturity. VoiceOver reads the chart as one sentence.
 *
 * Touching the chart selects the nearest contract (a horizontal drag scrubs along the curve), and a
 * read-out line above the chart shows its published symbol, annual yield and days to maturity;
 * tapping the read-out opens the contract. A mostly vertical drag is left to the board's list, so it
 * still scrolls and pulls to refresh.
 */
export function YieldCurve({ market, onOpenContract }: Props) {
  const { colors } = useTheme();
  const [width, setWidth] = useState(0);
  const [selectedSymbol, setSelectedSymbol] = useState<string | null>(null);
  const [shownMarketKey, setShownMarketKey] = useState(market.key);

  const points = useMemo(() => curvePointsOf(market), [market]);
  const layout = useMemo(
    () => curveLayout(points, { width, height: CHART_HEIGHT, padding: PADDING }),
    [points, width],
  );

  // Switching market clears the selection; a refresh keeps it only while its contract is still on
  // the curve (adjusted while rendering, so the stale selection is never drawn).
  if (shownMarketKey !== market.key) {
    setShownMarketKey(market.key);
    setSelectedSymbol(null);
  } else if (selectedSymbol !== null && !points.some((point) => point.symbol === selectedSymbol)) {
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

  const enough = points.length >= 2;
  if (!enough) {
    return (
      <View
        style={styles.container}
        accessible
        accessibilityRole="image"
        accessibilityLabel={curveAccessibilityLabel(market, points)}
        testID="yield-curve">
        <Text style={[styles.title, { color: colors.text }]}>Implied annual yield</Text>
        <Text style={[styles.empty, { color: colors.text }]} testID="yield-curve-empty">
          {NOT_ENOUGH_POINTS}
        </Text>
      </View>
    );
  }

  const readout = selected === null ? null : curveReadoutOf(market, selected);
  return (
    <View style={styles.container}>
      <Text style={[styles.title, { color: colors.text }]}>Implied annual yield</Text>
      <View style={styles.readoutLine}>
        {selected !== null && readout !== null ? (
          <Pressable
            onPress={() => onOpenContract(market.key, selected.symbol)}
            style={({ pressed }) => [styles.readoutButton, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel={readout.accessibilityLabel}
            accessibilityHint="Shows contract details"
            hitSlop={8}
            testID="curve-readout">
            <Text style={[styles.readout, { color: colors.primary }]} numberOfLines={1}>
              {readout.text}
            </Text>
          </Pressable>
        ) : (
          <Text style={[styles.hint, { color: colors.text }]} numberOfLines={1} testID="curve-readout-hint">
            {CURVE_READOUT_HINT}
          </Text>
        )}
      </View>
      <View
        style={styles.chart}
        onLayout={onLayout}
        accessible
        accessibilityRole="image"
        accessibilityLabel={curveAccessibilityLabel(market, points)}
        testID="yield-curve">
        {width > 0 ? (
          <Svg width={width} height={CHART_HEIGHT} testID="yield-curve-svg">
            {layout.yTicks.map((tick) => (
              <Line
                key={`grid-${tick.value}`}
                x1={layout.plot.left}
                x2={layout.plot.left + layout.plot.width}
                y1={tick.position}
                y2={tick.position}
                stroke={colors.border}
                strokeWidth={1}
              />
            ))}
            {selected !== null ? (
              <Line
                x1={selected.x}
                x2={selected.x}
                y1={layout.plot.top}
                y2={layout.plot.top + layout.plot.height}
                stroke={colors.text}
                strokeOpacity={0.35}
                strokeWidth={1}
                testID="yield-curve-guide"
              />
            ) : null}
            <Path
              d={layout.path}
              fill="none"
              stroke={colors.primary}
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
              testID="yield-curve-line"
            />
            {layout.points.map((point) => (
              <Circle
                key={point.symbol}
                cx={point.x}
                cy={point.y}
                r={3}
                fill={colors.primary}
                testID="yield-curve-point"
              />
            ))}
            {selected !== null ? (
              <Circle
                cx={selected.x}
                cy={selected.y}
                r={6}
                fill={colors.primary}
                stroke={colors.background}
                strokeWidth={2}
                testID="yield-curve-selected"
              />
            ) : null}
            {layout.yLabels.map((label) => (
              <SvgText
                key={`y-${label.value}`}
                x={layout.plot.left - 8}
                y={label.y + LABEL_SIZE * 0.35}
                fontSize={LABEL_SIZE}
                fill={colors.text}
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
                fontSize={LABEL_SIZE}
                fill={colors.text}
                fillOpacity={0.7}
                textAnchor={layout.xLabels.length === 1 ? 'middle' : i === 0 ? 'start' : 'end'}>
                {label.text}
              </SvgText>
            ))}
          </Svg>
        ) : null}
        {/* Takes every touch on the chart, so locations are always relative to the chart's box. */}
        <View
          style={StyleSheet.absoluteFill}
          {...touchHandlers}
          testID="yield-curve-touch"
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { paddingHorizontal: 20, paddingBottom: 12 },
  title: { fontSize: 13, fontWeight: '600', opacity: 0.6, marginBottom: 4 },
  readoutLine: { height: READOUT_HEIGHT, justifyContent: 'center', alignItems: 'flex-start' },
  readoutButton: { maxWidth: '100%' },
  pressed: { opacity: 0.5 },
  readout: { fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'] },
  hint: { fontSize: 13, opacity: 0.5 },
  chart: { height: CHART_HEIGHT, userSelect: 'none' },
  empty: { fontSize: 13, opacity: 0.6, paddingVertical: 12 },
});
