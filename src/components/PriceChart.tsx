import { useTheme } from 'expo-router';
import { useMemo, useState } from 'react';
import { StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import Svg, { Circle, Line, Path, Text as SvgText } from 'react-native-svg';

import type { PricePoint } from '../data/funds/schema.ts';
import {
  hasEnoughPrices,
  NOT_ENOUGH_PRICES,
  priceChartAccessibilityLabel,
  priceChartLayout,
  widestPriceLabel,
} from '../lib/price-chart.ts';

/** Height of the chart itself; the width follows the screen. */
const CHART_HEIGHT = 160;
const LABEL_SIZE = 11;
/** Rough width of one label character, to leave room on the left for the widest price label. */
const CHAR_WIDTH = LABEL_SIZE * 0.62;

/** Room for the lowest/highest price labels on the left and the date labels underneath. */
function paddingFor(series: readonly PricePoint[]) {
  return { top: 10, right: 10, bottom: 24, left: Math.max(40, Math.ceil(widestPriceLabel(series) * CHAR_WIDTH) + 14) };
}

/**
 * A fund's published daily prices as a line, lifted where a price is missing, labelled with the
 * lowest and highest price and the first and last date. Read by VoiceOver as one sentence.
 */
export function PriceChart({ series }: { series: readonly PricePoint[] }) {
  const { colors } = useTheme();
  const [width, setWidth] = useState(0);
  const enough = useMemo(() => hasEnoughPrices(series), [series]);
  const label = useMemo(() => priceChartAccessibilityLabel(series), [series]);
  const layout = useMemo(
    () => priceChartLayout(series, { width, height: CHART_HEIGHT, padding: paddingFor(series) }),
    [series, width],
  );

  const onLayout = (event: LayoutChangeEvent) => {
    const measured = Math.round(event.nativeEvent.layout.width);
    if (measured !== width) setWidth(measured);
  };

  return (
    <View style={styles.container} accessible accessibilityRole="image" accessibilityLabel={label} testID="price-chart">
      <Text style={[styles.title, { color: colors.text }]}>Price history</Text>
      {enough ? (
        <View style={styles.chart} onLayout={onLayout}>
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
              {layout.yLabels.map((label) => (
                <SvgText
                  key={`y-${label.value}`}
                  x={layout.plot.left - 8}
                  y={label.y + LABEL_SIZE * 0.35}
                  fontSize={LABEL_SIZE}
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
                  fontSize={LABEL_SIZE}
                  fill={colors.text}
                  fillOpacity={0.7}
                  textAnchor={layout.xLabels.length === 1 ? 'middle' : i === 0 ? 'start' : 'end'}
                  testID="price-chart-x-label">
                  {label.text}
                </SvgText>
              ))}
            </Svg>
          ) : null}
        </View>
      ) : (
        <Text style={[styles.empty, { color: colors.text }]} testID="price-chart-empty">
          {NOT_ENOUGH_PRICES}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { paddingHorizontal: 20, paddingBottom: 12 },
  title: { fontSize: 13, fontWeight: '600', opacity: 0.6, marginBottom: 4 },
  chart: { height: CHART_HEIGHT },
  empty: { fontSize: 13, opacity: 0.6, paddingVertical: 12 },
});
