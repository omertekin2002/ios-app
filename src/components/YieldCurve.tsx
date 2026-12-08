import { memo, useCallback, useMemo } from 'react';

import type { Market } from '../data/market/schema.ts';
import {
  curveAccessibilityLabel,
  curveLayout,
  curvePointsOf,
  curveReadoutOf,
  widestCurveLabel,
  type PlacedPoint,
} from '../lib/curve.ts';
import { chartLeftPadding, type ChartLabels } from '../lib/text-scale.ts';
// Extensionless, so iOS resolves `TermCurveChart.native.tsx` (the native chart) and the web the SVG one.
import { CHART_HEIGHT, TermCurveChart } from './TermCurveChart';

export const NOT_ENOUGH_POINTS = 'Not enough contracts with a yield to draw a curve.';

type Props = {
  market: Market;
  /** Opens a contract's detail screen; the read-out calls it for the selected contract. */
  onOpenContract: (marketKey: string, symbol: string) => void;
};

/**
 * The selected market's implied annual yield curve: one dot per available contract with a
 * published yield, by days to maturity, with the touch read-out the price curve shares
 * (`TermCurveChart`). VoiceOver reads the chart as one sentence.
 *
 * Memoized: it re-renders only when its market or handler changes, not with the board around it.
 */
export const YieldCurve = memo(function YieldCurve({ market, onOpenContract }: Props) {
  const points = useMemo(() => curvePointsOf(market), [market]);
  const layoutFor = useCallback(
    (width: number, labels: ChartLabels) =>
      curveLayout(points, {
        width,
        height: CHART_HEIGHT,
        // Room for the min/max yield labels on the left (56 at the default text size) and the
        // maturity labels underneath, both as large as the labels are drawn.
        padding: {
          top: 10,
          right: 10,
          bottom: labels.bottomPadding,
          left: chartLeftPadding(widestCurveLabel(points), labels, 56),
        },
        labelGap: labels.gap,
      }),
    [points],
  );
  const readoutOf = useCallback((point: PlacedPoint) => curveReadoutOf(market, point), [market]);
  const onOpen = useCallback((symbol: string) => onOpenContract(market.key, symbol), [market.key, onOpenContract]);
  const accessibilityLabel = useMemo(() => curveAccessibilityLabel(market, points), [market, points]);

  return (
    <TermCurveChart
      title="Implied annual yield"
      testID="yield-curve"
      accessibilityLabel={accessibilityLabel}
      enough={points.length >= 2}
      emptyText={NOT_ENOUGH_POINTS}
      layoutFor={layoutFor}
      readoutOf={readoutOf}
      resetKey={market.key}
      onOpen={onOpen}
    />
  );
});
