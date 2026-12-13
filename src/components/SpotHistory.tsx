import { memo, useCallback, useMemo, type ReactNode } from 'react';
import { View } from 'react-native';

import { useContractHistory } from '../hooks/useContractHistory.tsx';
import { HISTORY_HEADING, spotHistoryCaption, spotHistoryOf } from '../lib/contract-history.ts';
// Extensionless, so iOS resolves `HistoryChart.native.tsx` (native VadeChartView) and the web the SVG chart.
import { HistoryChart } from './HistoryChart';
import { HistoryLoading, HistoryUnavailable } from './HistoryStatus.tsx';
import { SectionHeader } from './SectionHeader.tsx';

type Props = {
  /** The market key, e.g. `USDTRY`: its archive is loaded when this section first shows. */
  market: string;
};

/**
 * The spot screen's "History" section: a chart of the spot price futuresyield published with each
 * archived close of the market (`spot.last` from its history archive), with a caption. It shares the
 * archive, its cache and its download with the market's contract screens (`useContractHistory`), and
 * loads on its own: a spinner, or "History unavailable." with "Try again", stay inside the section, so
 * the spot header and the Alert section never wait for it. `HistoryChart` reads the chart by touch and
 * VoiceOver, as on a contract. There is no Yield/Price switch: the spot has only a price.
 */
export const SpotHistory = memo(function SpotHistory({ market }: Props) {
  const { view, refresh } = useContractHistory(market);
  const history = view.kind === 'ready' ? view.history : null;
  const savedCopy = view.kind === 'ready' && view.savedCopy;
  const shown = useMemo(() => (history === null ? null : spotHistoryOf(history)), [history]);
  const caption = useMemo(
    () => (history === null ? [] : spotHistoryCaption(history, savedCopy)),
    [history, savedCopy],
  );
  const retry = useCallback(() => void refresh(), [refresh]);

  let body: ReactNode;
  if (view.kind === 'loading') {
    body = <HistoryLoading />;
  } else if (view.kind === 'unavailable') {
    body = <HistoryUnavailable onRetry={retry} />;
  } else if (shown !== null) {
    body = (
      <HistoryChart resetKey={`${market}/spot`} series={shown.series} measure={shown.measure} caption={caption} />
    );
  }

  return (
    <View testID="spot-history">
      <SectionHeader title={HISTORY_HEADING} spaced testID="spot-heading-history" />
      {body}
    </View>
  );
});
