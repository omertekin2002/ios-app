import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { parseMarketSnapshot, type SpotTrend } from '../data/market/schema.ts';
import {
  FASTEST_NOTE,
  paceRateText,
  SPOT_PACE_NOTE,
  spotPaceHeadline,
  spotPaceHeadlineLabel,
  spotPaceSelectionNote,
  spotPaceSourceText,
  spotPaceWindowLabel,
  spotPaceWindowRange,
  spotPaceWindowTitle,
} from './spot-pace.ts';
import { DEFAULT_SEPARATORS, setNumberSeparators } from './separators.ts';

const TURKISH = { decimal: ',', grouping: '.' } as const;

/** `text` with its no-break spaces as plain spaces, to compare with written-out text. */
function plain(text: string): string {
  return text.replace(/\u00a0/g, ' ');
}

/** USD/TRY's spot pace as futuresyield published it on 2026-12-11 (the shape the issue quotes). */
const live: SpotTrend = {
  lookbackDays: 30,
  startDate: '2026-11-11',
  startSpot: 50.2368,
  endDate: '2026-12-11',
  endSpot: 51.20619,
  annualizedPercent: 26.179662805648807,
  selection: 'highest_daily_factor',
  source: 'Daily close via borsapy FX history vs. current spot',
  windows: [
    { lookbackDays: 365, startDate: '2025-12-11', startSpot: 42.6046, endDate: '2026-12-11', endSpot: 51.20619, annualizedPercent: 20.189345751397326 },
    { lookbackDays: 180, startDate: '2026-06-12', startSpot: 46.2874, endDate: '2026-12-11', endSpot: 51.20619, annualizedPercent: 22.450437257308664 },
    { lookbackDays: 30, startDate: '2026-11-11', startSpot: 50.2368, endDate: '2026-12-11', endSpot: 51.20619, annualizedPercent: 26.179662805648807 },
  ],
};

test('says it is past pace and not a forecast', () => {
  assert.match(SPOT_PACE_NOTE, /published pace/);
  assert.match(SPOT_PACE_NOTE, /Not a forecast\.$/);
});

test('writes the headline as the board writes annual yields', () => {
  assert.equal(spotPaceHeadline(live, DEFAULT_SEPARATORS), '26.18% / yr over a 30-day lookback');
  assert.equal(paceRateText(20.189345751397326, DEFAULT_SEPARATORS), '20.19% / yr');
  assert.equal(spotPaceHeadline({ ...live, lookbackDays: 1 }, DEFAULT_SEPARATORS), '26.18% / yr over a 1-day lookback');
});

test('notes the fastest window only for the highest_daily_factor selection', () => {
  assert.equal(spotPaceSelectionNote(live), FASTEST_NOTE);
  assert.equal(spotPaceSelectionNote({ selection: null }), null);
  assert.equal(spotPaceSelectionNote({ selection: 'latest_window' }), null);
  assert.equal(
    spotPaceHeadlineLabel(live, 4, DEFAULT_SEPARATORS),
    '26.18% a year over a 30-day lookback, from 50.2368 on 11 Nov 2026 to 51.2062 on 11 Dec 2026. ' +
      'The fastest of the windows futuresyield measured.',
  );
  assert.equal(
    spotPaceHeadlineLabel({ ...live, selection: null }, 4, DEFAULT_SEPARATORS),
    '26.18% a year over a 30-day lookback, from 50.2368 on 11 Nov 2026 to 51.2062 on 11 Dec 2026.',
  );
});

test('names the published lookback, not a duration: a weekend can stretch the measured span', () => {
  // The 180-day window futuresyield published on 11 Dec started 182 days back, on 12 Jun.
  const [, half] = live.windows;
  assert.equal(spotPaceWindowTitle(half!, DEFAULT_SEPARATORS), '180-day lookback · 22.45% / yr');
  assert.equal(plain(spotPaceWindowRange(half!, 4, DEFAULT_SEPARATORS)), '12 Jun 2026 46.2874 → 11 Dec 2026 51.2062');
  assert.doesNotMatch(spotPaceHeadline(live, DEFAULT_SEPARATORS), /last|days/);
});

test('writes each window with its published dates and spots in the market price digits', () => {
  const [year] = live.windows;
  assert.equal(spotPaceWindowTitle(year!, DEFAULT_SEPARATORS), '365-day lookback · 20.19% / yr');
  assert.equal(plain(spotPaceWindowRange(year!, 4, DEFAULT_SEPARATORS)), '11 Dec 2025 42.6046 → 11 Dec 2026 51.2062');
  assert.equal(
    spotPaceWindowLabel(year!, 4, DEFAULT_SEPARATORS),
    '365-day lookback: 20.19% a year, from 42.6046 on 11 Dec 2025 to 51.2062 on 11 Dec 2026.',
  );
  // Two price digits, with grouping, as XAU/TRY would write it.
  assert.equal(
    plain(spotPaceWindowRange({ ...year!, startSpot: 5890.61268744239, endSpot: 6012.5 }, 2, DEFAULT_SEPARATORS)),
    '11 Dec 2025 5,890.61 → 11 Dec 2026 6,012.50',
  );
  // A date that isn't YYYY-MM-DD is shown as published.
  assert.equal(plain(spotPaceWindowRange({ ...year!, startDate: 'last year' }, 4, DEFAULT_SEPARATORS)), 'last year 42.6046 → 11 Dec 2026 51.2062');
});

test('wraps a window range only between its dates and prices, never inside a date or before the arrow', () => {
  assert.equal(
    spotPaceWindowRange(live.windows[0]!, 4, DEFAULT_SEPARATORS),
    '11\u00a0Dec\u00a02025 42.6046\u00a0→ 11\u00a0Dec\u00a02026 51.2062',
  );
});

test('writes numbers with Turkish separators without changing a digit', () => {
  const [, half] = live.windows;
  assert.equal(spotPaceHeadline(live, TURKISH), '26,18% / yr over a 30-day lookback');
  assert.equal(spotPaceWindowTitle(half!, TURKISH), '180-day lookback · 22,45% / yr');
  assert.equal(plain(spotPaceWindowRange(half!, 4, TURKISH)), '12 Jun 2026 46,2874 → 11 Dec 2026 51,2062');
  assert.equal(
    spotPaceWindowLabel(half!, 4, TURKISH),
    '180-day lookback: 22,45% a year, from 46,2874 on 12 Jun 2026 to 51,2062 on 11 Dec 2026.',
  );
  assert.equal(
    plain(spotPaceWindowRange({ ...half!, startSpot: 5890.61268744239, endSpot: 6012.5 }, 2, TURKISH)),
    '12 Jun 2026 5.890,61 → 11 Dec 2026 6.012,50',
  );
  assert.equal(
    spotPaceHeadlineLabel(live, 4, TURKISH),
    `26,18% a year over a 30-day lookback, from 50,2368 on 11 Nov 2026 to 51,2062 on 11 Dec 2026. ${FASTEST_NOTE}`,
  );
});

test("follows the device's separators by default", () => {
  setNumberSeparators(TURKISH);
  try {
    assert.equal(spotPaceHeadline(live), '26,18% / yr over a 30-day lookback');
  } finally {
    setNumberSeparators(DEFAULT_SEPARATORS);
  }
});

test('captions the published source, and nothing when there is none', () => {
  assert.equal(spotPaceSourceText(live), 'Source: Daily close via borsapy FX history vs. current spot.');
  assert.equal(spotPaceSourceText({ source: 'borsapy.' }), 'Source: borsapy.');
  assert.equal(spotPaceSourceText({ source: null }), null);
});

test('shows only published values: no yield, carry or expected spot appears in any text', () => {
  const fixture = parseMarketSnapshot(
    JSON.parse(readFileSync(new URL('../data/market/fixtures/market.v4.json', import.meta.url), 'utf8')),
  );
  const usd = fixture.markets.USDTRY!;
  const trend = usd.spotTrend!;
  const texts = [
    SPOT_PACE_NOTE,
    spotPaceHeadline(trend, DEFAULT_SEPARATORS),
    spotPaceHeadlineLabel(trend, usd.priceDigits, DEFAULT_SEPARATORS),
    ...trend.windows.flatMap((window) => [
      spotPaceWindowTitle(window, DEFAULT_SEPARATORS),
      plain(spotPaceWindowRange(window, usd.priceDigits, DEFAULT_SEPARATORS)),
      spotPaceWindowLabel(window, usd.priceDigits, DEFAULT_SEPARATORS),
    ]),
  ];
  assert.equal(texts[1], '22.18% / yr over a 180-day lookback');
  assert.deepEqual(
    trend.windows.map((window) => spotPaceWindowTitle(window, DEFAULT_SEPARATORS)),
    ['365-day lookback · 19.75% / yr', '180-day lookback · 22.18% / yr', '30-day lookback · 19.66% / yr'],
  );
  for (const text of texts) {
    assert.doesNotMatch(text, /\byield|\bcarry|\bexpected|\bprofit/i, text);
  }
});
