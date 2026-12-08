import { useTheme } from '../nav';
import { memo, useCallback, useMemo, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';

import { HISTORY_CURVE_PREFERENCE_KEY } from '../data/market/curve-preference.ts';
import { chartAdjustableProps, useChartTouch } from '../hooks/useChartTouch.ts';
import { useContractHistory } from '../hooks/useContractHistory.tsx';
import { useCurvePreference } from '../hooks/useCurvePreference.ts';
import { useTextScale } from '../hooks/useTextScale.ts';
import { nearestPointAt } from '../lib/chart-touch.ts';
import {
  contractHistoryOf,
  hasEnoughCloses,
  HISTORY_HEADING,
  HISTORY_LOADING,
  HISTORY_READOUT_HINT,
  HISTORY_STEP_HINT,
  HISTORY_SWITCH_LABELS,
  HISTORY_UNAVAILABLE,
  historyAccessibilityLabel,
  historyCaption,
  historyLayout,
  historyReadoutOf,
  NOT_ENOUGH_CLOSES,
  selectableCloses,
  widestHistoryLabel,
  type ContractHistorySeries,
  type HistoryMeasure,
} from '../lib/contract-history.ts';
import { chartLeftPadding, readoutLinesOf, readoutMinHeight } from '../lib/text-scale.ts';
import { CurveSwitcher } from './CurveSwitcher.tsx';
import { LineChartSvg } from './LineChartSvg.tsx';
import { SectionHeader } from './SectionHeader.tsx';

/** Height of the chart itself, at every text size, as on a fund's price chart; the width follows the screen. */
const CHART_HEIGHT = 160;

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
 * waits for it.
 *
 * The chart reads one close at a time, as a fund's price chart does: a tap selects the nearest close
 * with a published value (a horizontal drag scrubs along the line), and a read-out line above the
 * chart shows its session date and value. VoiceOver reads the chart as one adjustable element: its
 * summary, then the selected close's read-out as the value, and a swipe up or down steps to the next
 * or previous published close. A mostly vertical drag is left to the screen, so it still scrolls and
 * pulls to refresh. Switching between Yield and Price clears the selection.
 *
 * On iOS Metro resolves `ContractHistory.native.tsx` (drawn by `VadeChartView` instead of SVG).
 */
export const ContractHistory = memo(function ContractHistory({ market, symbol }: Props) {
  const { colors } = useTheme();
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
    body = (
      <View style={styles.state} testID="history-loading">
        <ActivityIndicator accessibilityLabel={HISTORY_LOADING} />
      </View>
    );
  } else if (view.kind === 'unavailable') {
    body = (
      <View style={styles.state} testID="history-unavailable">
        <Text style={[styles.message, { color: colors.text }]}>{HISTORY_UNAVAILABLE}</Text>
        <Pressable
          onPress={retry}
          accessibilityRole="button"
          style={({ pressed }) => [styles.retry, pressed && styles.pressed]}
          testID="history-retry">
          <Text style={[styles.retryText, { color: colors.primary }]}>Try again</Text>
        </Pressable>
      </View>
    );
  } else if (shown !== null) {
    // Keyed by contract and view: another contract, or the other view, starts with nothing selected.
    body = (
      <HistoryChart
        key={`${market}/${symbol}/${curve}`}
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

function HistoryChart({
  series,
  measure,
  caption,
}: {
  series: ContractHistorySeries;
  measure: HistoryMeasure;
  caption: readonly string[];
}) {
  const { colors } = useTheme();
  const { fontScale, chartLabels: labels, windowWidth } = useTextScale();
  // The chart spans the window less the container's side padding, so the first frame already draws it.
  const [width, setWidth] = useState(() => Math.max(0, windowWidth - 40));
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const enough = useMemo(() => hasEnoughCloses(series), [series]);
  const label = useMemo(() => historyAccessibilityLabel(series, measure), [series, measure]);
  const layout = useMemo(
    () =>
      historyLayout(series, measure, {
        width,
        height: CHART_HEIGHT,
        padding: {
          top: 10,
          right: 10,
          bottom: labels.bottomPadding,
          left: chartLeftPadding(widestHistoryLabel(series, measure), labels, 40),
        },
        labelGap: labels.gap,
      }),
    [series, measure, width, labels],
  );
  const keys = useMemo(() => selectableCloses(layout), [layout]);
  // Enough lines for the hint and every close's read-out, so selecting one never moves the chart.
  const readoutHeight = useMemo(() => {
    const texts = [HISTORY_READOUT_HINT, ...layout.points.map((point) => historyReadoutOf(point, measure).text)];
    return readoutMinHeight(fontScale, readoutLinesOf(texts, width, fontScale));
  }, [layout, measure, width, fontScale]);

  // A refresh (pull to refresh, or the archive arriving after the saved copy) keeps the selection
  // only while its date still has a published value in this view and the chart is still drawn
  // (adjusted while rendering, so a stale selection is never drawn).
  if (selectedDate !== null && (!enough || !keys.includes(selectedDate))) {
    setSelectedDate(null);
  }

  const selected =
    selectedDate === null ? null : (layout.points.find((point) => point.date === selectedDate) ?? null);
  const readout = selected === null ? null : historyReadoutOf(selected, measure);

  // Touches select by date: tap, scrub, or a vertical drag left to the screen.
  const touchHandlers = useChartTouch({
    keyAt: (x) => nearestPointAt(layout, x)?.date ?? null,
    selectedKey: selectedDate,
    onSelect: setSelectedDate,
  });

  // One adjustable element: a VoiceOver swipe up or down steps through the same selection as touch.
  const adjustable = chartAdjustableProps({
    label,
    hint: HISTORY_STEP_HINT,
    keys,
    valueText: readout?.accessibilityLabel ?? null,
    updateSelection: setSelectedDate,
  });

  const onLayout = (event: LayoutChangeEvent) => {
    const measured = Math.round(event.nativeEvent.layout.width);
    if (measured !== width) setWidth(measured);
  };

  return (
    <View style={styles.container}>
      {enough ? (
        <>
          <View style={[styles.readoutLine, { minHeight: readoutHeight }]}>
            {readout !== null ? (
              <Text
                style={[styles.readout, { color: colors.text }]}
                accessibilityLabel={readout.accessibilityLabel}
                testID="history-readout">
                {readout.text}
              </Text>
            ) : (
              <Text style={[styles.hint, { color: colors.text }]} testID="history-readout-hint">
                {HISTORY_READOUT_HINT}
              </Text>
            )}
          </View>
          <View style={styles.chart} onLayout={onLayout} {...adjustable} testID="history-chart">
            {width > 0 ? (
              <LineChartSvg
                layout={layout}
                width={width}
                height={CHART_HEIGHT}
                labels={labels}
                selected={selected}
                testIDPrefix="history-chart"
              />
            ) : null}
            {/* Takes every touch on the chart, so locations are always relative to the chart's box. */}
            <View style={StyleSheet.absoluteFill} {...touchHandlers} testID="history-chart-touch" />
          </View>
        </>
      ) : (
        <Text style={[styles.message, { color: colors.text }]} testID="history-not-enough">
          {NOT_ENOUGH_CLOSES}
        </Text>
      )}
      {caption.map((line, index) => (
        <Text key={index} style={[styles.caption, { color: colors.text }]} testID="history-caption">
          {line}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { paddingHorizontal: 20, paddingBottom: 4 },
  // Its minHeight follows the text size: 20 at the default size.
  readoutLine: { justifyContent: 'center', alignItems: 'flex-start' },
  readout: { fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'] },
  hint: { fontSize: 13, opacity: 0.5 },
  chart: { height: CHART_HEIGHT, userSelect: 'none' },
  state: { paddingHorizontal: 20, paddingVertical: 12, alignItems: 'flex-start', gap: 8 },
  message: { fontSize: 15, opacity: 0.7, paddingVertical: 4 },
  retry: { paddingVertical: 4 },
  retryText: { fontSize: 15, fontWeight: '600' },
  pressed: { opacity: 0.6 },
  caption: { fontSize: 12, opacity: 0.6, paddingTop: 4 },
});
