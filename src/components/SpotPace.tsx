import { useTheme } from '../nav';
import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import type { Market } from '../data/market/schema.ts';
import {
  SPOT_PACE_HEADING,
  SPOT_PACE_NOTE,
  spotPaceHeadline,
  spotPaceHeadlineLabel,
  spotPaceSelectionNote,
  spotPaceSourceText,
  spotPaceWindowLabel,
  spotPaceWindowRange,
  spotPaceWindowTitle,
} from '../lib/spot-pace.ts';
import { SectionHeader } from './SectionHeader.tsx';

type Props = { market: Pick<Market, 'priceDigits' | 'spotTrend'> };

/**
 * The spot screen's "Past pace" section: futuresyield's published pace of the spot over past windows
 * (`spot_trend`), said to be past pace and not a forecast. The headline with its published start and
 * end (and "the fastest of the windows futuresyield measured" when futuresyield chose it that way),
 * then one row per published window, then the published source. Each names its `lookback_days` as a
 * lookback, since a weekend or holiday can stretch the measured span. Every value is as published:
 * nothing is compared with a yield.
 * Nothing renders, not even the heading, when the market publishes no trend (EUR/TRY and XAU/TRY).
 */
export const SpotPace = memo(function SpotPace({ market }: Props) {
  const { colors } = useTheme();
  // `?? null`: a snapshot object built before the field existed reads as no trend.
  const trend = market.spotTrend ?? null;
  if (trend === null) return null;
  const note = spotPaceSelectionNote(trend);
  const source = spotPaceSourceText(trend);

  return (
    <View testID="spot-pace">
      <SectionHeader title={SPOT_PACE_HEADING} spaced testID="spot-heading-pace" />
      <Text style={[styles.note, { color: colors.text }]} testID="spot-pace-note">
        {SPOT_PACE_NOTE}
      </Text>
      <View
        style={[styles.headline, { borderBottomColor: colors.border }]}
        accessible
        accessibilityLabel={spotPaceHeadlineLabel(trend, market.priceDigits)}
        testID="spot-pace-headline">
        <Text style={[styles.headlineText, { color: colors.text }]} testID="spot-pace-headline-text">
          {spotPaceHeadline(trend)}
        </Text>
        <Text style={[styles.secondary, { color: colors.text }]} testID="spot-pace-headline-range">
          {spotPaceWindowRange(trend, market.priceDigits)}
        </Text>
        {note === null ? null : (
          <Text style={[styles.secondary, { color: colors.text }]} testID="spot-pace-selection">
            {note}
          </Text>
        )}
      </View>
      {trend.windows.map((window, index) => (
        <View
          key={index}
          style={[styles.window, { borderBottomColor: colors.border }]}
          accessible
          accessibilityLabel={spotPaceWindowLabel(window, market.priceDigits)}
          testID="spot-pace-window">
          <Text style={[styles.windowTitle, { color: colors.text }]} testID="spot-pace-window-title">
            {spotPaceWindowTitle(window)}
          </Text>
          <Text style={[styles.secondary, { color: colors.text }]} testID="spot-pace-window-range">
            {spotPaceWindowRange(window, market.priceDigits)}
          </Text>
        </View>
      ))}
      {source === null ? null : (
        <Text style={[styles.caption, { color: colors.text }]} testID="spot-pace-source">
          {source}
        </Text>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  note: { fontSize: 13, opacity: 0.7, paddingHorizontal: 20, paddingBottom: 4 },
  headline: {
    paddingHorizontal: 20,
    paddingVertical: 12,
    gap: 2,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headlineText: { fontSize: 17, fontWeight: '600', fontVariant: ['tabular-nums'] },
  window: {
    paddingHorizontal: 20,
    paddingVertical: 10,
    gap: 2,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  windowTitle: { fontSize: 15, fontWeight: '600', fontVariant: ['tabular-nums'] },
  secondary: { fontSize: 13, opacity: 0.7, fontVariant: ['tabular-nums'] },
  caption: { fontSize: 12, opacity: 0.6, paddingHorizontal: 20, paddingTop: 4 },
});
