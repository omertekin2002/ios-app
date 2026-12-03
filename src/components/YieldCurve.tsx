import { useTheme } from 'expo-router';
import { useMemo, useState } from 'react';
import { StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import Svg, { Circle, Line, Path, Text as SvgText } from 'react-native-svg';

import type { Market } from '../data/market/schema.ts';
import { curveAccessibilityLabel, curveLayout, curvePointsOf } from '../lib/curve.ts';

/** Height of the chart itself; the width follows the screen. */
const CHART_HEIGHT = 160;
/** Room for the min/max yield labels on the left and the maturity labels underneath. */
const PADDING = { top: 10, right: 10, bottom: 24, left: 56 };
const LABEL_SIZE = 11;

export const NOT_ENOUGH_POINTS = 'Not enough contracts with a yield to draw a curve.';

/**
 * The selected market's implied annual yield curve: one dot per available contract with a
 * published yield, by days to maturity. Read by VoiceOver as one sentence.
 */
export function YieldCurve({ market }: { market: Market }) {
  const { colors } = useTheme();
  const [width, setWidth] = useState(0);
  const points = useMemo(() => curvePointsOf(market), [market]);
  const layout = useMemo(
    () => curveLayout(points, { width, height: CHART_HEIGHT, padding: PADDING }),
    [points, width],
  );

  const onLayout = (event: LayoutChangeEvent) => {
    const measured = Math.round(event.nativeEvent.layout.width);
    if (measured !== width) setWidth(measured);
  };

  const enough = points.length >= 2;
  return (
    <View
      style={styles.container}
      accessible
      accessibilityRole="image"
      accessibilityLabel={curveAccessibilityLabel(market, points)}
      testID="yield-curve">
      <Text style={[styles.title, { color: colors.text }]}>Implied annual yield</Text>
      {enough ? (
        <View style={styles.chart} onLayout={onLayout}>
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
                <Circle key={point.symbol} cx={point.x} cy={point.y} r={3} fill={colors.primary} />
              ))}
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
        </View>
      ) : (
        <Text style={[styles.empty, { color: colors.text }]} testID="yield-curve-empty">
          {NOT_ENOUGH_POINTS}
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
