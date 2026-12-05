import { useCallback, useMemo } from 'react';

import type { Market } from '../data/market/schema.ts';
import {
  NOT_ENOUGH_PRICED_CONTRACTS,
  priceCurveAccessibilityLabel,
  priceCurveLayout,
  priceCurvePointsOf,
  priceCurveReadoutOf,
  widestPriceCurveLabel,
  type PriceCurvePoint,
} from '../lib/price-curve.ts';
import { chartLeftPadding, type ChartLabels } from '../lib/text-scale.ts';
import { CHART_HEIGHT, TermCurveChart } from './TermCurveChart.tsx';

type Props = {
  market: Market;
  /** Opens a contract's detail screen; the read-out calls it for the selected contract. */
  onOpenContract: (marketKey: string, symbol: string) => void;
};

/**
 * The selected market's futures price curve: one dot per available contract with a published last
 * price, by days to maturity, with a dashed line at the published spot. It shares the yield curve's
 * drawing and touch read-out (`TermCurveChart`). VoiceOver reads the chart as one sentence.
 */
export function PriceCurve({ market, onOpenContract }: Props) {
  const points = useMemo(() => priceCurvePointsOf(market), [market]);
  const layoutFor = useCallback(
    (width: number, labels: ChartLabels) => {
      // Room on the left for the widest price label (e.g. "6,875.00"), and for the maturity labels
      // underneath, both as large as the labels are drawn.
      const left = chartLeftPadding(widestPriceCurveLabel(market, points), labels, 56);
      return priceCurveLayout(market, points, {
        width,
        height: CHART_HEIGHT,
        padding: { top: 10, right: 10, bottom: labels.bottomPadding, left },
        labelGap: labels.gap,
      });
    },
    [market, points],
  );
  const readoutOf = useCallback(
    (point: PriceCurvePoint) => priceCurveReadoutOf(market, point),
    [market],
  );
  const onOpen = useCallback((symbol: string) => onOpenContract(market.key, symbol), [market.key, onOpenContract]);

  return (
    <TermCurveChart
      title="Futures price"
      testID="price-curve"
      accessibilityLabel={priceCurveAccessibilityLabel(market, points)}
      enough={points.length >= 2}
      emptyText={NOT_ENOUGH_PRICED_CONTRACTS}
      layoutFor={layoutFor}
      readoutOf={readoutOf}
      resetKey={market.key}
      onOpen={onOpen}
    />
  );
}
