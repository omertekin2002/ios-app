/**
 * The board's last-update cue: a short line on a contract row whose published `updated_at` falls on
 * an earlier Istanbul calendar day than the file's `market_date`, e.g. "Last update Fri 18:09".
 *
 * The cue says when the contract last traded, as published, never how long ago, and never computes
 * anything from its prices. A market where no contract has traded on `market_date` yet (a pre-open
 * board) shows no cue at all, so the whole board is never marked.
 *
 * Days and times are Istanbul's (UTC+3 all year), whatever the device's time zone or the
 * timestamp's offset, and are computed by hand rather than with `Intl`.
 *
 * Pure module: no React Native imports, so `node --test` can run it directly.
 */

import type { Contract } from '../data/market/schema.ts';
import { ISTANBUL_OFFSET_MS } from './freshness.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

/** A cue 7 or more days back names its date, so its weekday is never ambiguous. */
const DATE_CUE_DAYS = 7;

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

/** An Istanbul calendar day and wall-clock time. */
export type IstanbulDate = {
  /** `YYYY-MM-DD`. */
  date: string;
  /** `HH:MM`, 24-hour. */
  time: string;
};

/** What a row shows and what VoiceOver says. */
export type LastUpdateCue = {
  /** e.g. "Last update Fri 18:09" or "Last update 4 Dec 18:09". */
  text: string;
  /** e.g. "Last update Friday 18:09" or "Last update 4 December 18:09". */
  spoken: string;
};

/** A date and time with a `Z` or `±HH:MM` offset; seconds and fractions optional. */
const TIMESTAMP = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|[+-](\d{2}):(\d{2}))$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function pad(value: number, width = 2): string {
  return String(value).padStart(width, '0');
}

/** True when year, month and day name a real day (no 30 February). */
function isRealDay(year: number, month: number, day: number): boolean {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** Midnight UTC of a `YYYY-MM-DD` day, as a day number to compare days by; `null` when invalid. */
function dayNumberOf(date: string): number | null {
  const match = DATE.exec(date);
  if (match === null) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (!isRealDay(year, month, day)) return null;
  return Date.UTC(year, month - 1, day) / DAY_MS;
}

/**
 * The Istanbul calendar day and time of a published ISO 8601 timestamp in any offset or `Z`, e.g.
 * `2026-12-13T22:30:00Z` is `{ date: '2026-12-14', time: '01:30' }`. `null` for anything that isn't
 * a valid timestamp with an offset (a timestamp without one would depend on the device's zone).
 */
export function istanbulDateOf(iso: string | null | undefined): IstanbulDate | null {
  if (typeof iso !== 'string') return null;
  const match = TIMESTAMP.exec(iso);
  if (match === null) return null;
  const [year, month, day, hour, minute] = [1, 2, 3, 4, 5].map((index) => Number(match[index]));
  const second = match[6] === undefined ? 0 : Number(match[6]);
  const offsetHour = match[7] === undefined ? 0 : Number(match[7]);
  const offsetMinute = match[8] === undefined ? 0 : Number(match[8]);
  if (
    !isRealDay(year!, month!, day!) ||
    hour! > 23 ||
    minute! > 59 ||
    second > 59 ||
    offsetHour > 23 ||
    offsetMinute > 59
  ) {
    return null;
  }
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  const istanbul = new Date(ms + ISTANBUL_OFFSET_MS);
  return {
    date: `${pad(istanbul.getUTCFullYear(), 4)}-${pad(istanbul.getUTCMonth() + 1)}-${pad(istanbul.getUTCDate())}`,
    time: `${pad(istanbul.getUTCHours())}:${pad(istanbul.getUTCMinutes())}`,
  };
}

/** True when at least one contract has an `updated_at` on `marketDate`, as an Istanbul day. */
export function marketHasTradeOn(contracts: readonly Pick<Contract, 'updatedAt'>[], marketDate: string): boolean {
  if (dayNumberOf(marketDate) === null) return false;
  return contracts.some((contract) => istanbulDateOf(contract.updatedAt)?.date === marketDate);
}

/**
 * The cue for one contract, or `null` when the market isn't `armed` (see {@link marketHasTradeOn}),
 * when `updated_at` is missing or unreadable, when `marketDate` is empty or isn't a real
 * `YYYY-MM-DD` day, or when the update is on or after `marketDate`.
 */
export function lastUpdateCueOf(
  contract: Pick<Contract, 'updatedAt'>,
  marketDate: string,
  armed: boolean,
): LastUpdateCue | null {
  if (!armed) return null;
  const market = dayNumberOf(marketDate);
  const updated = istanbulDateOf(contract.updatedAt);
  if (market === null || updated === null) return null;
  const day = dayNumberOf(updated.date);
  if (day === null) return null;
  const daysBack = market - day;
  if (daysBack < 1) return null;

  const date = new Date(day * DAY_MS);
  if (daysBack < DATE_CUE_DAYS) {
    const weekday = WEEKDAYS[date.getUTCDay()]!;
    return {
      text: `Last update ${weekday.slice(0, 3)} ${updated.time}`,
      spoken: `Last update ${weekday} ${updated.time}`,
    };
  }
  const month = MONTHS[date.getUTCMonth()]!;
  const dayOfMonth = date.getUTCDate();
  return {
    text: `Last update ${dayOfMonth} ${month.slice(0, 3)} ${updated.time}`,
    spoken: `Last update ${dayOfMonth} ${month} ${updated.time}`,
  };
}

/**
 * Every cue a market's rows show, by symbol (a contract with none is absent), worked out once per
 * market and file for the full list and the Pinned section alike.
 */
export function lastUpdateCuesOf(
  contracts: readonly Pick<Contract, 'symbol' | 'updatedAt'>[],
  marketDate: string,
): ReadonlyMap<string, LastUpdateCue> {
  const cues = new Map<string, LastUpdateCue>();
  const armed = marketHasTradeOn(contracts, marketDate);
  if (!armed) return cues;
  for (const contract of contracts) {
    const cue = lastUpdateCueOf(contract, marketDate, armed);
    if (cue !== null) cues.set(contract.symbol, cue);
  }
  return cues;
}
