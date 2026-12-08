import { useTheme } from '../nav';
import { memo } from 'react';
import { StyleSheet, View, type ColorValue } from 'react-native';
import Svg, { Circle, Line, Path, Text as SvgText } from 'react-native-svg';

import type { PlacedPrice, PriceChartLayout } from '../lib/price-chart.ts';
import type { ChartLabels } from '../lib/text-scale.ts';

type Props = {
  layout: PriceChartLayout;
  width: number;
  height: number;
  labels: ChartLabels;
  /** The selected point, marked with a guide line and a larger dot; none when absent. */
  selected?: PlacedPrice | null;
  /** Prefix of every testID, e.g. `price-chart` gives `price-chart-svg`, `price-chart-line`… */
  testIDPrefix: string;
};

type StaticLineProps = {
  width: number;
  height: number;
  layout: PriceChartLayout;
  labelSize: number;
  lineColor: ColorValue;
  gridColor: ColorValue;
  textColor: ColorValue;
  testIDPrefix: string;
};

/**
 * Everything on the chart but the selection: grid lines, the line with its isolated points, and the
 * labels. Memoized, so selecting or scrubbing redraws only the overlay above it.
 */
const StaticLineChart = memo(function StaticLineChart({
  width,
  height,
  layout,
  labelSize,
  lineColor,
  gridColor,
  textColor,
  testIDPrefix,
}: StaticLineProps) {
  return (
    <Svg width={width} height={height} testID={`${testIDPrefix}-svg`}>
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
      <Path
        d={layout.path}
        fill="none"
        stroke={lineColor}
        strokeWidth={2}
        strokeLinejoin="round"
        strokeLinecap="round"
        testID={`${testIDPrefix}-line`}
      />
      {layout.isolated.map((point) => (
        <Circle key={point.index} cx={point.x} cy={point.y} r={2.5} fill={lineColor} />
      ))}
      {layout.yLabels.map((label) => (
        <SvgText
          key={`y-${label.value}`}
          x={layout.plot.left - 8}
          y={label.y + labelSize * 0.35}
          fontSize={labelSize}
          fill={textColor}
          fillOpacity={0.7}
          textAnchor="end"
          testID={`${testIDPrefix}-y-label`}>
          {label.text}
        </SvgText>
      ))}
      {layout.xLabels.map((label, i) => (
        <SvgText
          key={`x-${label.date}`}
          x={label.x}
          y={height - 6}
          fontSize={labelSize}
          fill={textColor}
          fillOpacity={0.7}
          textAnchor={layout.xLabels.length === 1 ? 'middle' : i === 0 ? 'start' : 'end'}
          testID={`${testIDPrefix}-x-label`}>
          {label.text}
        </SvgText>
      ))}
    </Svg>
  );
});

/**
 * A dated line chart laid out by `priceChartLayout` (a fund's price history, a contract's yield or
 * price history): grid lines, the line lifted at every gap, dots for isolated points, the lowest and
 * highest value labels on the left and the first and last date underneath. The selection guide and
 * dot sit in a separate overlay SVG so scrubbing never redraws the line or labels.
 */
export function LineChartSvg({ layout, width, height, labels, selected = null, testIDPrefix }: Props) {
  const { colors } = useTheme();
  return (
    <>
      <StaticLineChart
        width={width}
        height={height}
        layout={layout}
        labelSize={labels.size}
        lineColor={colors.primary}
        gridColor={colors.border}
        textColor={colors.text}
        testIDPrefix={testIDPrefix}
      />
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <Svg width={width} height={height} pointerEvents="none">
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
                testID={`${testIDPrefix}-guide`}
              />
              <Circle
                cx={selected.x}
                cy={selected.y}
                r={6}
                fill={colors.primary}
                stroke={colors.background}
                strokeWidth={2}
                testID={`${testIDPrefix}-selected`}
              />
            </>
          ) : null}
        </Svg>
      </View>
    </>
  );
}
