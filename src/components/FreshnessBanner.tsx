import { useTheme } from '../nav';
import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import type { MarketSnapshot } from '../data/market/schema.ts';
import { useNow } from '../hooks/useNow.ts';
import type { FreshnessBanner as Banner } from '../lib/freshness.ts';
import { fundsFreshnessBannerOf } from '../lib/funds-freshness.ts';
import { freshnessBannerOf } from '../lib/market-state.ts';
import { toneColor } from './colors.ts';

type BannerProps = { banner: Banner };

/**
 * Whether two banners say the same thing. The feeds' banners build a new object on every 30-second
 * clock tick, so comparing the five fields (not the object) skips the ticks that change no text.
 */
function sameBanner({ banner: a }: BannerProps, { banner: b }: BannerProps): boolean {
  return (
    a === b ||
    (a.tone === b.tone &&
      a.label === b.label &&
      a.age === b.age &&
      a.notice === b.notice &&
      a.accessibilityLabel === b.accessibilityLabel)
  );
}

/**
 * How old the shown data is, whether that is expected, and whether the last refresh failed. At a
 * large text size the age wraps under the label.
 */
export const FreshnessBanner = memo(function FreshnessBanner({ banner }: BannerProps) {
  const { colors } = useTheme();
  return (
    <View
      style={[styles.container, { borderColor: colors.border }]}
      accessible
      accessibilityRole="summary"
      accessibilityLabel={banner.accessibilityLabel}
      testID="freshness-banner">
      <View style={styles.line}>
        <View style={[styles.dot, { backgroundColor: toneColor(banner.tone, colors.text) }]} />
        <Text style={[styles.label, { color: colors.text }]} testID="freshness-label">
          {banner.label}
        </Text>
        <Text style={[styles.age, { color: colors.text }]} testID="freshness-age">
          {banner.age}
        </Text>
      </View>
      {banner.notice === null ? null : (
        <Text style={[styles.notice, { color: colors.text }]} testID="freshness-notice">
          {banner.notice}
        </Text>
      )}
    </View>
  );
}, sameBanner);

/**
 * The market feed's banner, reading the shared clock itself: the 30-second tick re-renders only this
 * banner, never the screen, its list or its charts.
 */
export const MarketFreshnessBanner = memo(function MarketFreshnessBanner({
  snapshot,
  notice,
}: {
  snapshot: MarketSnapshot;
  notice: string | null;
}) {
  const now = useNow();
  return <FreshnessBanner banner={freshnessBannerOf(snapshot, notice, now)} />;
});

/** The funds feed's banner, reading the shared clock itself (see {@link MarketFreshnessBanner}). */
export const FundsFreshnessBanner = memo(function FundsFreshnessBanner({
  fetchedAt,
  notice,
}: {
  fetchedAt: string;
  notice: string | null;
}) {
  const now = useNow();
  return <FreshnessBanner banner={fundsFreshnessBannerOf(fetchedAt, notice, now)} />;
});

const styles = StyleSheet.create({
  container: {
    marginHorizontal: 20,
    marginTop: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 4,
  },
  line: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  label: { flexShrink: 1, fontSize: 13, fontWeight: '600' },
  age: { flexShrink: 1, fontSize: 13, opacity: 0.6 },
  notice: { fontSize: 13 },
});
