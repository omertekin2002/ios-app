/**
 * How old fund-returns' `funds.json` is, and whether a newer file should be out by now.
 *
 * fund-returns publishes once per weekday: a cron-job.org call starts the update at 10:15 Istanbul
 * time, with a GitHub schedule fallback at 12:37, and nothing on Saturday or Sunday. The *expected*
 * publication is the latest weekday 10:15 Istanbul time at or before `now`. The shown file is up to
 * date while it was fetched at or after that time, or, during a grace period of 3 hours after it
 * (until 13:15, after the fallback run), at or after the publication before it. Otherwise it is
 * delayed: the newest file should be out and the shown one is older.
 *
 * So Friday's file stays up to date all weekend until Monday 13:15 Istanbul time. Turkish public
 * holidays are not known here and show as delayed, which is honest: no new data arrived.
 *
 * Pure module: no React Native imports, so `node --test` can run it directly.
 */

import { AGE_UNKNOWN, formatAge, freshnessBanner, type Freshness, type FreshnessBanner } from './freshness.ts';

/** Türkiye is on UTC+3 all year (no daylight saving time since 2016). */
const ISTANBUL_OFFSET_MS = 3 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
/** The weekday publication time, in ms after Istanbul midnight: 10:15. */
const PUBLISH_AT_MS = (10 * 60 + 15) * MINUTE_MS;
/** How long after the expected publication the previous file still counts as up to date. */
export const FUNDS_GRACE_MS = 3 * HOUR_MS;

/** The latest weekday 10:15 Istanbul time at or before `nowMs`, in ms since the epoch. */
export function latestFundsPublication(nowMs: number): number {
  const local = nowMs + ISTANBUL_OFFSET_MS;
  let candidate = Math.floor(local / DAY_MS) * DAY_MS + PUBLISH_AT_MS;
  if (candidate > local) candidate -= DAY_MS;
  for (;;) {
    const day = new Date(candidate).getUTCDay();
    if (day !== 0 && day !== 6) break;
    candidate -= DAY_MS;
  }
  return candidate - ISTANBUL_OFFSET_MS;
}

/**
 * Classifies a `funds.json` fetched at `fetchedAt` (ISO 8601) as seen at `now`: `fresh` (up to date)
 * or `stale` (delayed). An unreadable `fetchedAt` is delayed with an unknown age; one in the future
 * (a skewed device clock) counts as just fetched.
 */
export function fundsFreshnessOf(fetchedAt: string, now: Date | number): Freshness {
  const fetched = Date.parse(fetchedAt);
  const nowMs = new Date(now).getTime();
  if (Number.isNaN(fetched) || Number.isNaN(nowMs)) return { tone: 'stale', ageMs: null, ageText: AGE_UNKNOWN };

  const ageMs = Math.max(0, nowMs - fetched);
  const expected = latestFundsPublication(nowMs);
  // A future fetchedAt is after `expected` (never later than now), so it is up to date too.
  const upToDate =
    fetched >= expected ||
    (nowMs < expected + FUNDS_GRACE_MS && fetched >= latestFundsPublication(expected - 1));
  return { tone: upToDate ? 'fresh' : 'stale', ageMs, ageText: formatAge(ageMs) };
}

/** The fund screens' banner: "Up to date" or "Delayed", the age, and the refresh notice. */
export function fundsFreshnessBannerOf(fetchedAt: string, notice: string | null, now: Date | number): FreshnessBanner {
  const { tone, ageText } = fundsFreshnessOf(fetchedAt, now);
  return tone === 'fresh'
    ? freshnessBanner(tone, 'Up to date', 'Fund data is up to date.', ageText, notice)
    : freshnessBanner(tone, 'Delayed', 'Fund data is delayed.', ageText, notice);
}
