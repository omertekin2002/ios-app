import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

import { ANNOUNCE_SETTLE_MS, createSettledAnnouncer } from './announcer.ts';

function setUp(initial: string | null) {
  mock.timers.enable({ apis: ['setTimeout'] });
  const spoken: string[] = [];
  let text = initial;
  const announcer = createSettledAnnouncer(() => text, (said) => spoken.push(said));
  return {
    announcer,
    spoken,
    set(next: string | null) {
      text = next;
    },
  };
}

test('nothing is announced until something changes', (t) => {
  t.after(() => mock.timers.reset());
  const { spoken } = setUp('12 funds');
  mock.timers.tick(10 * ANNOUNCE_SETTLE_MS);
  assert.deepEqual(spoken, []);
});

test('typing a word announces its result once, after the list settles', (t) => {
  t.after(() => mock.timers.reset());
  const { announcer, spoken, set } = setUp(null);
  // The results after "d", "de", "den", "deni" and "deniz", each typed before the list settles.
  for (const result of ['9 of 12 funds', '4 of 12 funds', '2 of 12 funds', '2 of 12 funds', '1 of 12 funds']) {
    set(result);
    announcer.changed();
    mock.timers.tick(ANNOUNCE_SETTLE_MS - 1);
  }
  assert.deepEqual(spoken, []);
  mock.timers.tick(1);
  assert.deepEqual(spoken, ['1 of 12 funds']);
  mock.timers.tick(10 * ANNOUNCE_SETTLE_MS);
  assert.deepEqual(spoken, ['1 of 12 funds']);
});

test('the text is read when the wait ends, so a result that catches up late is the one spoken', (t) => {
  t.after(() => mock.timers.reset());
  const { announcer, spoken, set } = setUp('12 funds');
  announcer.changed();
  mock.timers.tick(ANNOUNCE_SETTLE_MS / 2);
  set('No funds match “xyz”.');
  mock.timers.tick(ANNOUNCE_SETTLE_MS / 2);
  assert.deepEqual(spoken, ['No funds match “xyz”.']);
});

test('separate changes, each left to settle, are each announced once', (t) => {
  t.after(() => mock.timers.reset());
  const { announcer, spoken, set } = setUp('12 funds');
  set('2 of 12 funds');
  announcer.changed();
  mock.timers.tick(ANNOUNCE_SETTLE_MS);
  set('12 funds');
  announcer.changed();
  mock.timers.tick(ANNOUNCE_SETTLE_MS);
  assert.deepEqual(spoken, ['2 of 12 funds', '12 funds']);
});

test('cancel drops a pending announcement, and nothing or an empty text is never spoken', (t) => {
  t.after(() => mock.timers.reset());
  const { announcer, spoken, set } = setUp('2 of 12 funds');
  announcer.changed();
  announcer.cancel();
  mock.timers.tick(10 * ANNOUNCE_SETTLE_MS);
  set(null);
  announcer.changed();
  mock.timers.tick(ANNOUNCE_SETTLE_MS);
  set('');
  announcer.changed();
  mock.timers.tick(ANNOUNCE_SETTLE_MS);
  assert.deepEqual(spoken, []);
});

test('a screen that loses focus during the wait announces nothing', (t) => {
  t.after(() => mock.timers.reset());
  mock.timers.enable({ apis: ['setTimeout'] });
  const spoken: string[] = [];
  let focused = true;
  // As useResultsAnnouncement reads it: nothing while the screen is not focused.
  const announcer = createSettledAnnouncer(() => (focused ? '2 of 12 funds' : null), (said) => spoken.push(said));
  announcer.changed();
  mock.timers.tick(ANNOUNCE_SETTLE_MS / 2);
  focused = false;
  mock.timers.tick(ANNOUNCE_SETTLE_MS);
  assert.deepEqual(spoken, []);
});
