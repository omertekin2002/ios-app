import assert from 'node:assert/strict';
import { test } from 'node:test';

import { formatAge, freshnessOf, isInRefreshWindow } from './freshness.ts';

const HOUR = 60 * 60 * 1000;

/** An Istanbul wall-clock time (UTC+3) as a Date. 2026-12-02 is a Wednesday. */
function istanbul(local: string): Date {
  return new Date(`${local}+03:00`);
}

function hoursBefore(date: Date, hours: number): string {
  return new Date(date.getTime() - hours * HOUR).toISOString();
}

test('a snapshot generated just now is fresh', () => {
  const now = istanbul('2026-12-02T14:00:00');
  assert.deepEqual(freshnessOf(now.toISOString(), 60, now), { tone: 'fresh', ageMs: 0, ageText: 'just now' });
});

test('up to two refresh intervals old is still fresh', () => {
  const now = istanbul('2026-12-02T14:00:00');
  assert.equal(freshnessOf(hoursBefore(now, 2), 60, now).tone, 'fresh');
  assert.equal(freshnessOf(hoursBefore(now, 2.01), 60, now).tone, 'stale');
  assert.equal(freshnessOf(hoursBefore(now, 2.5), 90, now).tone, 'fresh');
});

test('3 h old at 14:00 on a weekday is stale', () => {
  const now = istanbul('2026-12-02T14:00:00');
  assert.deepEqual(freshnessOf(hoursBefore(now, 3), 60, now), { tone: 'stale', ageMs: 3 * HOUR, ageText: '3 h ago' });
});

test('3 h old at 02:00 is closed', () => {
  const now = istanbul('2026-12-03T02:00:00');
  assert.equal(freshnessOf(hoursBefore(now, 3), 60, now).tone, 'closed');
});

test('on a Saturday an old snapshot is closed, even in the daytime', () => {
  const now = istanbul('2026-12-05T14:00:00');
  const fridayEvening = istanbul('2026-12-04T23:20:00').toISOString();
  const result = freshnessOf(fridayEvening, 60, now);
  assert.equal(result.tone, 'closed');
  assert.equal(result.ageText, '14 h ago');
});

test('a 1.5-day-old snapshot on a weekday is stale', () => {
  const now = istanbul('2026-12-02T14:00:00');
  const result = freshnessOf(hoursBefore(now, 36), 60, now);
  assert.equal(result.tone, 'stale');
  assert.equal(result.ageText, '1 d ago');
});

test('a generated_at in the future counts as fresh and does not crash', () => {
  const now = istanbul('2026-12-02T14:00:00');
  const future = new Date(now.getTime() + 5 * 60 * 1000).toISOString();
  assert.deepEqual(freshnessOf(future, 60, now), { tone: 'fresh', ageMs: 0, ageText: 'just now' });
});

test('keeps the published offset meaningful', () => {
  const now = new Date('2026-12-02T11:12:00Z');
  assert.equal(freshnessOf('2026-12-02T14:00:00+03:00', 60, now).ageText, '12 min ago');
});

test('falls back to a 60-minute interval when the snapshot does not say', () => {
  const now = istanbul('2026-12-02T14:00:00');
  assert.equal(freshnessOf(hoursBefore(now, 1.5), null, now).tone, 'fresh');
  assert.equal(freshnessOf(hoursBefore(now, 3), null, now).tone, 'stale');
});

test('an unreadable generated_at gives an unknown age, not a crash', () => {
  const now = istanbul('2026-12-02T14:00:00');
  assert.deepEqual(freshnessOf('not a date', 60, now), { tone: 'stale', ageMs: null, ageText: 'age unknown' });
});

test('the refresh window is weekdays 09:20 to 23:20 Istanbul time, inclusive', () => {
  assert.equal(isInRefreshWindow(istanbul('2026-12-02T09:19:00')), false);
  assert.equal(isInRefreshWindow(istanbul('2026-12-02T09:20:00')), true);
  assert.equal(isInRefreshWindow(istanbul('2026-12-02T23:20:00')), true);
  assert.equal(isInRefreshWindow(istanbul('2026-12-02T23:21:00')), false);
  assert.equal(isInRefreshWindow(istanbul('2026-12-07T10:00:00')), true); // Monday
  assert.equal(isInRefreshWindow(istanbul('2026-12-04T23:00:00')), true); // Friday
  assert.equal(isInRefreshWindow(istanbul('2026-12-06T12:00:00')), false); // Sunday
  // 21:00 UTC on Friday is already Saturday 00:00 in Istanbul.
  assert.equal(isInRefreshWindow(new Date('2026-12-04T21:00:00Z')), false);
});

test('formats ages in whole units, rounded down', () => {
  assert.equal(formatAge(59 * 1000), 'just now');
  assert.equal(formatAge(12 * 60 * 1000), '12 min ago');
  assert.equal(formatAge(59 * 60 * 1000 + 59 * 1000), '59 min ago');
  assert.equal(formatAge(HOUR), '1 h ago');
  assert.equal(formatAge(23.9 * HOUR), '23 h ago');
  assert.equal(formatAge(24 * HOUR), '1 d ago');
  assert.equal(formatAge(50 * HOUR), '2 d ago');
});
