import { useTheme } from 'expo-router';
import { useMemo, useState } from 'react';
import { StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import Svg, { Circle, Line, Path, Text as SvgText } from 'react-native-svg';

import type { PricePoint } from '../data/funds/schema.ts';
import { chartAdjustableProps, useChartTouch } from '../hooks/useChartTouch.ts';
import { useTextScale } from '../hooks/useTextScale.ts';
import { nearestPointAt } from '../lib/chart-touch.ts';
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
import { chartLeftPadding, readoutLinesOf, readoutMinHeight, type ChartLabels } from '../lib/text-scale.ts';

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
 * A fund's published daily prices as a line, lifted where a price is missing, labelled with the
 * lowest and highest price and the first and last date.
 *
 * VoiceOver reads the chart as one adjustable element: its one-sentence summary, then the selected
 * day's read-out as the value. Swiping up or down steps to the next or previous day with a
 * published price, through the same selection a touch makes. Without enough prices it is a static
 * image.
 *
 * Touching the chart selects the nearest day with a published price (a horizontal drag scrubs along
 * the line), and a read-out line above the chart shows its published date and price. A mostly
 * vertical drag is left to the detail screen, so it still scrolls and pulls to refresh.
 *
 * It follows the text size as the board's curves do: the labels grow up to a cap (the chart's
 * height never changes), and the read-out line wraps, reserving room for its longest text.
 */
export function PriceChart({ series, fundCode }: Props) {
  const { colors } = useTheme();
  const { fontScale, chartLabels: labels } = useTextScale();
  const [width, setWidth] = useState(0);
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

  // Touches select by date: tap, scrub, or a vertical drag left to the detail screen.
  const touchHandlers = useChartTouch({
    keyAt: (x) => nearestPointAt(layout, x)?.date ?? null,
    selectedKey: selectedDate,
    onSelect: setSelectedDate,
  });

  const onLayout = (event: LayoutChangeEvent) => {
    const measured = Math.round(event.nativeEvent.layout.width);
    if (measured !== width) setWidth(measured);
  };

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
  // One adjustable element: a VoiceOver swipe up or down steps through the same selection as touch.
  const adjustable = chartAdjustableProps({
    label,
    hint: PRICE_STEP_HINT,
    keys: layout.points.map((point) => point.date),
    selectedKey: selectedDate,
    valueText: readout?.accessibilityLabel ?? null,
    onSelect: setSelectedDate,
  });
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
      <View style={styles.chart} onLayout={onLayout} {...adjustable} testID="price-chart">
        {width > 0 ? (
          <Svg width={width} height={CHART_HEIGHT} testID="price-chart-svg">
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
                testID="price-chart-guide"
              />
            ) : null}
            <Path
              d={layout.path}
              fill="none"
              stroke={colors.primary}
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
              testID="price-chart-line"
            />
            {layout.isolated.map((point) => (
              <Circle key={point.index} cx={point.x} cy={point.y} r={2.5} fill={colors.primary} />
            ))}
            {selected !== null ? (
              <Circle
                cx={selected.x}
                cy={selected.y}
                r={6}
                fill={colors.primary}
                stroke={colors.background}
                strokeWidth={2}
                testID="price-chart-selected"
              />
            ) : null}
            {layout.yLabels.map((label) => (
              <SvgText
                key={`y-${label.value}`}
                x={layout.plot.left - 8}
                y={label.y + labels.size * 0.35}
                fontSize={labels.size}
                fill={colors.text}
                fillOpacity={0.7}
                textAnchor="end"
                testID="price-chart-y-label">
                {label.text}
              </SvgText>
            ))}
            {layout.xLabels.map((label, i) => (
              <SvgText
                key={`x-${label.date}`}
                x={label.x}
                y={CHART_HEIGHT - 6}
                fontSize={labels.size}
                fill={colors.text}
                fillOpacity={0.7}
                textAnchor={layout.xLabels.length === 1 ? 'middle' : i === 0 ? 'start' : 'end'}
                testID="price-chart-x-label">
                {label.text}
              </SvgText>
            ))}
          </Svg>
        ) : null}
        {/* Takes every touch on the chart, so locations are always relative to the chart's box. */}
        <View style={StyleSheet.absoluteFill} {...touchHandlers} testID="price-chart-touch" />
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
  chart: { height: CHART_HEIGHT, userSelect: 'none' },
  empty: { fontSize: 13, opacity: 0.6, paddingVertical: 12 },
});
