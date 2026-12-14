import assert from 'node:assert/strict';
import { test } from 'node:test';

import { istanbulDateOf, lastUpdateCueOf, lastUpdateCuesOf, marketHasTradeOn } from './last-update.ts';

const MARKET_DATE = '2026-12-14'; // a Monday

const at = (updatedAt: string | null) => ({ updatedAt });

test('reads the Istanbul day and time of a published timestamp in any offset', () => {
  assert.deepEqual(istanbulDateOf('2026-12-11T18:09:00+03:00'), { date: '2026-12-11', time: '18:09' });
  // Z: 22:30 UTC is 01:30 the next day in Istanbul.
  assert.deepEqual(istanbulDateOf('2026-12-13T22:30:00Z'), { date: '2026-12-14', time: '01:30' });
  assert.deepEqual(istanbulDateOf('2026-12-13T20:59:00Z'), { date: '2026-12-13', time: '23:59' });
  // Other offsets.
  assert.deepEqual(istanbulDateOf('2026-12-13T19:30:00-05:00'), { date: '2026-12-14', time: '03:30' });
  assert.deepEqual(istanbulDateOf('2026-12-14T08:15:00+09:00'), { date: '2026-12-14', time: '02:15' });
  assert.deepEqual(istanbulDateOf('2026-12-14T00:30:00+05:30'), { date: '2026-12-13', time: '22:00' });
  // Seconds and fractions are optional; seconds never round the minute up.
  assert.deepEqual(istanbulDateOf('2026-12-11T18:09+03:00'), { date: '2026-12-11', time: '18:09' });
  assert.deepEqual(istanbulDateOf('2026-12-11T18:09:59.999+03:00'), { date: '2026-12-11', time: '18:09' });
  // Across a month and a year.
  assert.deepEqual(istanbulDateOf('2026-12-31T21:00:00Z'), { date: '2027-01-01', time: '00:00' });
});

test('reads nothing from a value that is not a timestamp with an offset', () => {
  for (const value of [
    null,
    undefined,
    '',
    'not a date',
    '2026-12-11',
    '2026-12-11T18:09:00', // no offset: would depend on the device's zone
    '2026-12-11 18:09:00+03:00',
    'Fri Dec 11 2026 18:09:00 GMT+0300',
    '2026-02-30T10:00:00+03:00', // no 30 February
    '2026-13-01T10:00:00+03:00',
    '2026-12-11T24:00:00+03:00',
    '2026-12-11T18:60:00+03:00',
    '2026-12-11T18:09:00+3:00',
    ' 2026-12-11T18:09:00+03:00',
  ]) {
    assert.equal(istanbulDateOf(value), null, String(value));
  }
});

test('a market has a trade on its market date when one contract was updated that Istanbul day', () => {
  assert.equal(marketHasTradeOn([at(null), at('2026-12-14T10:05:00+03:00')], MARKET_DATE), true);
  // 22:30 UTC on the 13th is the 14th in Istanbul.
  assert.equal(marketHasTradeOn([at('2026-12-13T22:30:00Z')], MARKET_DATE), true);
  // Only earlier days, nothing, or unreadable values: no trade yet.
  assert.equal(marketHasTradeOn([at('2026-12-11T18:09:00+03:00'), at(null), at('junk')], MARKET_DATE), false);
  assert.equal(marketHasTradeOn([at('2026-12-13T20:59:00Z')], MARKET_DATE), false);
  assert.equal(marketHasTradeOn([], MARKET_DATE), false);
  // A missing or malformed market date never arms the market.
  assert.equal(marketHasTradeOn([at('2026-12-14T10:05:00+03:00')], ''), false);
  assert.equal(marketHasTradeOn([at('2026-12-14T10:05:00+03:00')], '14.12.2026'), false);
});

test('names the weekday and published time when the update is 1 to 6 days before the market date', () => {
  // A weekend gap: Friday's last trade on a Monday board.
  assert.deepEqual(lastUpdateCueOf(at('2026-12-11T18:09:00+03:00'), MARKET_DATE, true), {
    text: 'Last update Fri 18:09',
    spoken: 'Last update Friday 18:09',
  });
  assert.deepEqual(lastUpdateCueOf(at('2026-12-13T12:00:00+03:00'), MARKET_DATE, true), {
    text: 'Last update Sun 12:00',
    spoken: 'Last update Sunday 12:00',
  });
  // Six days back is still a weekday.
  assert.deepEqual(lastUpdateCueOf(at('2026-12-08T09:45:00+03:00'), MARKET_DATE, true), {
    text: 'Last update Tue 09:45',
    spoken: 'Last update Tuesday 09:45',
  });
  // The time is Istanbul's, whatever the offset: 15:09 UTC is 18:09 in Istanbul.
  assert.deepEqual(lastUpdateCueOf(at('2026-12-11T15:09:00Z'), MARKET_DATE, true), {
    text: 'Last update Fri 18:09',
    spoken: 'Last update Friday 18:09',
  });
  // 20:59 UTC on Sunday is 23:59 Sunday in Istanbul: still an earlier day.
  assert.equal(lastUpdateCueOf(at('2026-12-13T20:59:00Z'), MARKET_DATE, true)?.text, 'Last update Sun 23:59');
});

test('names the date when the update is 7 or more days before the market date', () => {
  assert.deepEqual(lastUpdateCueOf(at('2026-12-07T18:09:00+03:00'), MARKET_DATE, true), {
    text: 'Last update 7 Dec 18:09',
    spoken: 'Last update 7 December 18:09',
  });
  assert.deepEqual(lastUpdateCueOf(at('2026-12-04T18:09:00+03:00'), MARKET_DATE, true), {
    text: 'Last update 4 Dec 18:09',
    spoken: 'Last update 4 December 18:09',
  });
  // Across a month and a year.
  assert.deepEqual(lastUpdateCueOf(at('2026-09-30T17:30:00+03:00'), MARKET_DATE, true), {
    text: 'Last update 30 Sep 17:30',
    spoken: 'Last update 30 September 17:30',
  });
  assert.deepEqual(lastUpdateCueOf(at('2026-12-28T17:30:00+03:00'), '2027-01-04', true), {
    text: 'Last update 28 Dec 17:30',
    spoken: 'Last update 28 December 17:30',
  });
  // Exactly 6 days back across a year is still a weekday.
  assert.equal(lastUpdateCueOf(at('2026-12-29T17:30:00+03:00'), '2027-01-04', true)?.text, 'Last update Tue 17:30');
});

test('shows no cue for an update on or after the market date', () => {
  assert.equal(lastUpdateCueOf(at('2026-12-14T00:00:00+03:00'), MARKET_DATE, true), null);
  assert.equal(lastUpdateCueOf(at('2026-12-14T18:09:00+03:00'), MARKET_DATE, true), null);
  // 22:30 UTC on the 13th is already the 14th in Istanbul.
  assert.equal(lastUpdateCueOf(at('2026-12-13T22:30:00Z'), MARKET_DATE, true), null);
  assert.equal(lastUpdateCueOf(at('2026-12-15T09:30:00+03:00'), MARKET_DATE, true), null);
});

test('shows no cue when updated_at is missing or unreadable', () => {
  for (const updatedAt of [null, '', 'junk', '2026-12-11', '2026-12-11T18:09:00', '2026-02-30T10:00:00+03:00']) {
    assert.equal(lastUpdateCueOf(at(updatedAt), MARKET_DATE, true), null, String(updatedAt));
  }
});

test('shows no cue when the market date is empty or malformed', () => {
  for (const marketDate of ['', '2026-12', '14.12.2026', '2026-12-14T00:00:00+03:00', '2026-02-30', ' 2026-12-14']) {
    assert.equal(lastUpdateCueOf(at('2026-12-11T18:09:00+03:00'), marketDate, true), null, marketDate);
  }
});

test('shows no cue in a market where no contract has traded on the market date yet', () => {
  assert.equal(lastUpdateCueOf(at('2026-12-11T18:09:00+03:00'), MARKET_DATE, false), null);
});

test('works out every row\'s cue for a market, and none for an unarmed one', () => {
  const contracts = [
    { symbol: 'A', updatedAt: '2026-12-14T10:20:00+03:00' },
    { symbol: 'B', updatedAt: '2026-12-11T18:09:00+03:00' },
    { symbol: 'C', updatedAt: null },
    { symbol: 'D', updatedAt: '2026-12-04T17:00:00+03:00' },
  ];
  const cues = lastUpdateCuesOf(contracts, MARKET_DATE);
  assert.deepEqual([...cues.keys()], ['B', 'D']);
  assert.equal(cues.get('B')?.text, 'Last update Fri 18:09');
  assert.equal(cues.get('D')?.text, 'Last update 4 Dec 17:00');

  // A pre-open board: every contract still has Friday's update, so none is marked.
  const preOpen = contracts.filter((contract) => contract.symbol !== 'A');
  assert.equal(lastUpdateCuesOf(preOpen, MARKET_DATE).size, 0);
  assert.equal(lastUpdateCuesOf(contracts, '').size, 0);
});

test('does not depend on the device\'s time zone', () => {
  // The module reads only UTC fields, so the process's TZ cannot move a day; this checks the
  // result matches the fixed expectation under whatever TZ the test runs in.
  const before = process.env['TZ'];
  try {
    for (const zone of ['UTC', 'America/Los_Angeles', 'Pacific/Kiritimati', 'Europe/Istanbul']) {
      process.env['TZ'] = zone;
      assert.equal(lastUpdateCueOf(at('2026-12-11T18:09:00+03:00'), MARKET_DATE, true)?.text, 'Last update Fri 18:09');
      assert.equal(lastUpdateCueOf(at('2026-12-13T22:30:00Z'), MARKET_DATE, true), null);
    }
  } finally {
    if (before === undefined) delete process.env['TZ'];
    else process.env['TZ'] = before;
  }
});
