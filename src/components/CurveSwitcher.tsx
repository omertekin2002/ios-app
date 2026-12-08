import { memo } from 'react';

import { CURVE_KINDS, type CurveKind } from '../data/market/curve-preference.ts';
import { SegmentedControl } from './SegmentedControl.tsx';

const LABELS: Record<CurveKind, string> = { yield: 'Yield', price: 'Price' };
const BOARD_ACCESSIBILITY_LABELS: Readonly<Record<CurveKind, string>> = { yield: 'Yield curve', price: 'Price curve' };

type Props = {
  curve: CurveKind;
  onSelect: (curve: CurveKind) => void;
  /** What VoiceOver calls each segment; the board's "Yield curve" and "Price curve" by default. */
  accessibilityLabels?: Readonly<Record<CurveKind, string>>;
  /** Prefix of the test IDs (`<prefix>-switcher`, `<prefix>-tab-yield`, `<prefix>-tab-price`); `curve` on the board. */
  testIDPrefix?: string;
};

/**
 * Two segments, Yield and Price: above the board's chart (the implied annual yield curve or the
 * futures price curve), and under a contract's "History" heading (its archived yield or price).
 */
export const CurveSwitcher = memo(function CurveSwitcher({
  curve,
  onSelect,
  accessibilityLabels = BOARD_ACCESSIBILITY_LABELS,
  testIDPrefix = 'curve',
}: Props) {
  return (
    <SegmentedControl
      options={CURVE_KINDS}
      selected={curve}
      onSelect={onSelect}
      labels={LABELS}
      accessibilityLabels={accessibilityLabels}
      accessibilityLabel="Chart"
      testIDPrefix={testIDPrefix}
    />
  );
});
