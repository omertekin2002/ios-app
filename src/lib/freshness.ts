/**
 * How old a snapshot is, and whether that age is expected.
 *
 * futuresyield publishes hourly on weekdays between 09:20 and 23:20 Istanbul time. A snapshot is
 * `fresh` while it is at most two refresh intervals old. An older one is `stale` while new data
 * should be arriving (inside that window) and `closed` outside it, when no update is expected.
 *
 * Pure module: no React Native imports, so `node --test` can run it directly.
 */

export type FreshnessTone = 'fresh' | 'stale' | 'closed';

export type Freshness = {
  tone: FreshnessTone;
  /** Age in milliseconds, never negative; `null` when `generated_at` cannot be read. */
  ageMs: number | null;
  /** "just now", "12 min ago", "3 h ago", "1 d ago", or "age unknown". */
  ageText: string;
};

/** The age text when the timestamp cannot be read. */
export const AGE_UNKNOWN = 'age unknown';

/** Used when the snapshot does not say how often it is refreshed. */
export const DEFAULT_REFRESH_INTERVAL_MINUTES = 60;

/** Türkiye is on UTC+3 all year (no daylight saving time since 2016). */
export const ISTANBUL_OFFSET_MS = 3 * 60 * 60 * 1000;
/** The refresh window in minutes after Istanbul midnight, inclusive: 09:20–23:20. */
const WINDOW_START_MINUTE = 9 * 60 + 20;
const WINDOW_END_MINUTE = 23 * 60 + 20;

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** True on Monday–Friday between 09:20 and 23:20 Istanbul time. */
export function isInRefreshWindow(now: Date | number): boolean {
  const istanbul = new Date(new Date(now).getTime() + ISTANBUL_OFFSET_MS);
  const day = istanbul.getUTCDay();
  if (day === 0 || day === 6) return false;
  const minute = istanbul.getUTCHours() * 60 + istanbul.getUTCMinutes();
  return minute >= WINDOW_START_MINUTE && minute <= WINDOW_END_MINUTE;
}

/** "just now" under a minute, then whole minutes, hours or days, rounded down. */
export function formatAge(ageMs: number): string {
  if (ageMs < MINUTE_MS) return 'just now';
  if (ageMs < HOUR_MS) return `${Math.floor(ageMs / MINUTE_MS)} min ago`;
  if (ageMs < DAY_MS) return `${Math.floor(ageMs / HOUR_MS)} h ago`;
  return `${Math.floor(ageMs / DAY_MS)} d ago`;
}

/**
 * What a freshness banner shows, for either feed: the futures board (`market-state.ts`) or the
 * fund data (`funds-freshness.ts`).
 */
export type FreshnessBanner = {
  tone: FreshnessTone;
  /** "Up to date", "Delayed" or "Market closed". */
  label: string;
  /** "Updated 12 min ago", or "Update time unknown". */
  age: string;
  notice: string | null;
  /** Everything above as one sentence for VoiceOver. */
  accessibilityLabel: string;
};

/**
 * A banner from a feed's tone, its label and VoiceOver sentence for that tone (e.g. "Market data is
 * delayed."), the age text from {@link formatAge} (or "age unknown"), and the refresh notice.
 */
export function freshnessBanner(
  tone: FreshnessTone,
  label: string,
  sentence: string,
  ageText: string,
  notice: string | null,
): FreshnessBanner {
  const age = ageText === AGE_UNKNOWN ? 'Update time unknown' : `Updated ${ageText}`;
  const spoken = `${sentence} ${age}.`;
  return {
    tone,
    label,
    age,
    notice,
    accessibilityLabel: notice === null ? spoken : `${spoken} ${notice}`,
  };
}

/**
 * Classifies a snapshot published at `generatedAt` (ISO 8601) as seen at `now`.
 * A `generatedAt` in the future (a skewed device clock) counts as just generated.
 */
export function freshnessOf(
  generatedAt: string,
  refreshIntervalMinutes: number | null | undefined,
  now: Date | number,
): Freshness {
  const generated = Date.parse(generatedAt);
  const nowMs = new Date(now).getTime();
  const expected = isInRefreshWindow(nowMs) ? 'stale' : 'closed';
  if (Number.isNaN(generated) || Number.isNaN(nowMs)) {
    return { tone: expected, ageMs: null, ageText: AGE_UNKNOWN };
  }

  const ageMs = Math.max(0, nowMs - generated);
  const interval =
    typeof refreshIntervalMinutes === 'number' && refreshIntervalMinutes > 0
      ? refreshIntervalMinutes
      : DEFAULT_REFRESH_INTERVAL_MINUTES;
  const tone = ageMs <= 2 * interval * MINUTE_MS ? 'fresh' : expected;
  return { tone, ageMs, ageText: formatAge(ageMs) };
}
