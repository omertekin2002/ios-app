import assert from 'node:assert/strict';
import { test } from 'node:test';

import { fundsFreshnessBannerOf, fundsFreshnessOf, latestFundsPublication } from './funds-freshness.ts';

/** An Istanbul wall-clock time (UTC+3) as a Date. 2026-12-04 is a Friday, 2026-12-07 a Monday. */
function istanbul(local: string): Date {
  return new Date(`${local}+03:00`);
}

/** A file as fund-returns publishes it: 32 s after 10:15 Istanbul time on `day`. */
function publishedOn(day: string): string {
  return istanbul(`${day}T10:15:32`).toISOString();
}

const THURSDAY = publishedOn('2026-12-03');
const FRIDAY = publishedOn('2026-12-04');

test('the expected publication is the latest weekday 10:15 Istanbul time at or before now', () => {
  const at = (local: string) => new Date(latestFundsPublication(istanbul(local).getTime())).toISOString();
  assert.equal(at('2026-12-04T10:15:00'), istanbul('2026-12-04T10:15:00').toISOString());
  assert.equal(at('2026-12-04T10:14:59'), istanbul('2026-12-03T10:15:00').toISOString());
  assert.equal(at('2026-12-05T12:00:00'), istanbul('2026-12-04T10:15:00').toISOString());
  assert.equal(at('2026-12-06T23:59:00'), istanbul('2026-12-04T10:15:00').toISOString());
  assert.equal(at('2026-12-07T09:00:00'), istanbul('2026-12-04T10:15:00').toISOString());
  assert.equal(at('2026-12-07T10:16:00'), istanbul('2026-12-07T10:15:00').toISOString());
});

test("a weekday after 10:15 with today's file is up to date", () => {
  assert.deepEqual(fundsFreshnessOf(FRIDAY, istanbul('2026-12-04T10:25:32')), {
    tone: 'fresh',
    ageMs: 10 * 60 * 1000,
    ageText: '10 min ago',
  });
  assert.equal(fundsFreshnessOf(FRIDAY, istanbul('2026-12-04T23:00:00')).tone, 'fresh');
});

test("a weekday at 11:00 with the previous weekday's file is still up to date (inside the grace)", () => {
  const result = fundsFreshnessOf(THURSDAY, istanbul('2026-12-04T11:00:00'));
  assert.equal(result.tone, 'fresh');
  assert.equal(result.ageText, '1 d ago');
  // Up to 13:15, after the 12:37 fallback run.
  assert.equal(fundsFreshnessOf(THURSDAY, istanbul('2026-12-04T13:14:59')).tone, 'fresh');
  assert.equal(fundsFreshnessOf(THURSDAY, istanbul('2026-12-04T13:15:00')).tone, 'stale');
});

test("a weekday at 14:00 with the previous weekday's file is delayed", () => {
  assert.deepEqual(fundsFreshnessOf(THURSDAY, istanbul('2026-12-04T14:00:00')), {
    tone: 'stale',
    ageMs: istanbul('2026-12-04T14:00:00').getTime() - Date.parse(THURSDAY),
    ageText: '1 d ago',
  });
});

test("before 10:15 the previous weekday's file is up to date", () => {
  assert.equal(fundsFreshnessOf(THURSDAY, istanbul('2026-12-04T09:00:00')).tone, 'fresh');
});

test("Friday's file is up to date on Saturday, Sunday and Monday 09:00", () => {
  for (const local of ['2026-12-05T12:00:00', '2026-12-06T23:00:00', '2026-12-07T09:00:00', '2026-12-07T13:00:00']) {
    assert.equal(fundsFreshnessOf(FRIDAY, istanbul(local)).tone, 'fresh', local);
  }
  assert.equal(fundsFreshnessOf(FRIDAY, istanbul('2026-12-06T12:00:00')).ageText, '2 d ago');
});

test("Monday 14:00 with Friday's file is delayed", () => {
  assert.equal(fundsFreshnessOf(FRIDAY, istanbul('2026-12-07T14:00:00')).tone, 'stale');
});

test('a file two publications behind is delayed even inside the grace', () => {
  assert.equal(fundsFreshnessOf(THURSDAY, istanbul('2026-12-07T11:00:00')).tone, 'stale');
  assert.equal(fundsFreshnessOf(THURSDAY, istanbul('2026-12-05T12:00:00')).tone, 'stale');
});

test('an unreadable fetchedAt is delayed with an unknown age', () => {
  const now = istanbul('2026-12-04T11:00:00');
  assert.deepEqual(fundsFreshnessOf('not a date', now), { tone: 'stale', ageMs: null, ageText: 'age unknown' });
  assert.deepEqual(fundsFreshnessOf('', now), { tone: 'stale', ageMs: null, ageText: 'age unknown' });
  const banner = fundsFreshnessBannerOf('not a date', null, now);
  assert.equal(banner.label, 'Delayed');
  assert.equal(banner.age, 'Update time unknown');
  assert.equal(banner.accessibilityLabel, 'Fund data is delayed. Update time unknown.');
});

test('a fetchedAt in the future counts as just fetched and up to date', () => {
  const now = istanbul('2026-12-04T10:20:00');
  const future = new Date(now.getTime() + 5 * 60 * 1000).toISOString();
  assert.deepEqual(fundsFreshnessOf(future, now), { tone: 'fresh', ageMs: 0, ageText: 'just now' });
  // Even on a weekend, and before the day's publication.
  assert.equal(fundsFreshnessOf(publishedOn('2026-12-08'), istanbul('2026-12-06T09:00:00')).tone, 'fresh');
});

test('the Istanbul day boundary: 21:30Z on Sunday is already Monday 00:30 in Istanbul', () => {
  const sundayLateUtc = new Date('2026-12-06T21:30:00Z');
  // Still before Monday's 10:15, so Friday's file is the expected one.
  assert.equal(new Date(latestFundsPublication(sundayLateUtc.getTime())).toISOString(), '2026-12-04T07:15:00.000Z');
  assert.equal(fundsFreshnessOf(FRIDAY, sundayLateUtc).tone, 'fresh');
  // Monday 07:30Z is 10:30 Istanbul: Monday's file is now expected, Friday's is in the grace.
  assert.equal(fundsFreshnessOf(FRIDAY, new Date('2026-12-07T07:30:00Z')).tone, 'fresh');
  // Monday 11:00Z is 14:00 Istanbul, past the grace: Friday's file is delayed.
  assert.equal(fundsFreshnessOf(FRIDAY, new Date('2026-12-07T11:00:00Z')).tone, 'stale');
  // Thursday 21:30Z is Friday 00:30 Istanbul: Thursday's file is still the latest.
  assert.equal(fundsFreshnessOf(THURSDAY, new Date('2026-12-03T21:30:00Z')).tone, 'fresh');
});

test('the banner names fund data, gives the age and carries the notice', () => {
  const fresh = fundsFreshnessBannerOf(FRIDAY, null, istanbul('2026-12-04T13:15:32'));
  assert.deepEqual(fresh, {
    tone: 'fresh',
    label: 'Up to date',
    age: 'Updated 3 h ago',
    notice: null,
    accessibilityLabel: 'Fund data is up to date. Updated 3 h ago.',
  });

  const delayed = fundsFreshnessBannerOf(THURSDAY, 'Offline, showing saved data.', istanbul('2026-12-04T14:00:00'));
  assert.deepEqual(delayed, {
    tone: 'stale',
    label: 'Delayed',
    age: 'Updated 1 d ago',
    notice: 'Offline, showing saved data.',
    accessibilityLabel: 'Fund data is delayed. Updated 1 d ago. Offline, showing saved data.',
  });
});
