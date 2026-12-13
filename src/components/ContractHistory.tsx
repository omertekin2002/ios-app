import { memo, useCallback, useMemo, type ReactNode } from 'react';
import { View } from 'react-native';

import { HISTORY_CURVE_PREFERENCE_KEY } from '../data/market/curve-preference.ts';
import { useContractHistory } from '../hooks/useContractHistory.tsx';
import { useCurvePreference } from '../hooks/useCurvePreference.ts';
import { contractHistoryOf, HISTORY_HEADING, HISTORY_SWITCH_LABELS, historyCaption } from '../lib/contract-history.ts';
import { CurveSwitcher } from './CurveSwitcher.tsx';
// Extensionless, so iOS resolves `HistoryChart.native.tsx` (native VadeChartView) and the web the SVG chart.
import { HistoryChart } from './HistoryChart';
import { HistoryLoading, HistoryUnavailable } from './HistoryStatus.tsx';
import { SectionHeader } from './SectionHeader.tsx';

type Props = {
  /** The market key, e.g. `USDTRY`: its archive is loaded when this section first shows. */
  market: string;
  /** The contract's published symbol, e.g. `USDTRYZ2026`. */
  symbol: string;
};

/**
 * The contract detail screen's "History" section: a Yield/Price switch, then a chart of the contract's
 * published annual yield, or its published last price, at each archived close from futuresyield's
 * history archive, with a caption. The switch's choice is remembered on the device
 * (`vade.history.curve.v1`, the same for every contract). The section loads on its own (a spinner, or
 * "History unavailable." with "Try again", stay inside the section), so the rest of the screen never
 * waits for it. `HistoryChart` reads the chart by touch and VoiceOver; switching between Yield and
 * Price clears the selection.
 */
export const ContractHistory = memo(function ContractHistory({ market, symbol }: Props) {
  const { view, refresh } = useContractHistory(market);
  const { curve, loaded: curveLoaded, select: selectCurve } = useCurvePreference(HISTORY_CURVE_PREFERENCE_KEY);
  const history = view.kind === 'ready' ? view.history : null;
  const savedCopy = view.kind === 'ready' && view.savedCopy;
  const shown = useMemo(
    () => (history === null ? null : contractHistoryOf(history, symbol, curve)),
    [history, symbol, curve],
  );
  const caption = useMemo(
    () => (history === null || shown === null ? [] : historyCaption(history, shown.series, savedCopy)),
    [history, shown, savedCopy],
  );
  const retry = useCallback(() => void refresh(), [refresh]);

  let body: ReactNode;
  // The remembered view is read before the chart shows, so it never opens on the wrong one first.
  if (view.kind === 'loading' || !curveLoaded) {
    body = <HistoryLoading />;
  } else if (view.kind === 'unavailable') {
    body = <HistoryUnavailable onRetry={retry} />;
  } else if (shown !== null) {
    // Another contract, or the other view, starts with nothing selected.
    body = (
      <HistoryChart
        resetKey={`${market}/${symbol}/${curve}`}
        series={shown.series}
        measure={shown.measure}
        caption={caption}
      />
    );
  }

  return (
    <View testID="contract-history">
      <SectionHeader title={HISTORY_HEADING} testID="detail-heading-history" />
      {curveLoaded ? (
        <CurveSwitcher
          curve={curve}
          onSelect={selectCurve}
          accessibilityLabels={HISTORY_SWITCH_LABELS}
          testIDPrefix="history-curve"
        />
      ) : null}
      {body}
    </View>
  );
});
