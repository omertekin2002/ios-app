import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ALERT_NOTIFY_KEY, parseAlertNotify, readAlertNotify, saveAlertNotify } from './alert-notify.ts';
import { ALERTS_KEY } from './alerts.ts';
import type { KeyValueStorage } from './cache.ts';

class MemoryStorage implements KeyValueStorage {
  readonly items = new Map<string, string>();
  async getItem(key: string): Promise<string | null> {
    return this.items.get(key) ?? null;
  }
  async setItem(key: string, value: string): Promise<void> {
    this.items.set(key, value);
  }
}

const failingStorage: KeyValueStorage = {
  async getItem() {
    throw new Error('disk error');
  },
  async setItem() {
    throw new Error('disk error');
  },
};

test('the switch has its own versioned key, separate from the saved alerts', () => {
  assert.equal(ALERT_NOTIFY_KEY, 'vade.alerts.notify.v1');
  assert.notEqual(ALERT_NOTIFY_KEY, ALERTS_KEY);
});

test('a missing value reads as off', async () => {
  assert.equal(parseAlertNotify(null), false);
  assert.equal(await readAlertNotify(new MemoryStorage()), false);
});

test('a corrupt or wrongly shaped value reads as off', () => {
  for (const text of ['', 'not json', '{', 'true', '1', '"on"', 'null', '[]', '[true]', '{}', '{"notify":"true"}', '{"notify":1}', '{"on":true}']) {
    assert.equal(parseAlertNotify(text), false, text);
  }
});

test('a valid value reads back as saved, under its own key only', async () => {
  assert.equal(parseAlertNotify('{"notify":true}'), true);
  assert.equal(parseAlertNotify('{"notify":false}'), false);
  const storage = new MemoryStorage();
  assert.equal(await saveAlertNotify(storage, true), true);
  assert.equal(storage.items.get(ALERT_NOTIFY_KEY), '{"notify":true}');
  assert.deepEqual([...storage.items.keys()], [ALERT_NOTIFY_KEY]);
  assert.equal(await readAlertNotify(storage), true);
  assert.equal(await saveAlertNotify(storage, false), true);
  assert.equal(await readAlertNotify(storage), false);
});

test('an unreadable store reads as off and a refused write reports false without throwing', async () => {
  assert.equal(await readAlertNotify(failingStorage), false);
  assert.equal(await saveAlertNotify(failingStorage, true), false);
});
