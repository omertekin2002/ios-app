import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { HttpStatusError, NetworkError, TimeoutError } from '../data/market/fetch.ts';
import { InvalidMarketDataError, parseMarketSnapshot, UnsupportedSchemaError } from '../data/market/schema.ts';
import { initialLoadStateFrom } from './load-state.ts';
import {
  freshnessBannerOf,
  initialMarketState,
  marketReducer,
  marketViewOf,
  OFFLINE_NOTICE,
  REFRESH_FAILED_NOTICE,
  UPDATE_APP_MESSAGE,
  type MarketAction,
  type MarketState,
} from './market-state.ts';

function snapshot(generatedAt: string) {
  const raw = JSON.parse(readFileSync(new URL('../data/market/fixtures/market.v4.json', import.meta.url), 'utf8'));
  raw.generated_at = generatedAt;
  return parseMarketSnapshot(raw);
}

const OLDER = snapshot('2026-12-01T18:00:00+03:00');
const NEWER = snapshot('2026-12-02T10:00:00+03:00');

function run(...actions: MarketAction[]): MarketState {
  return actions.reduce(marketReducer, initialMarketState);
}

test('shows a loading screen until the cache is read and the first fetch ends', () => {
  assert.deepEqual(marketViewOf(initialMarketState), { kind: 'loading' });
  assert.deepEqual(marketViewOf(run({ type: 'cache-read', cached: null })), { kind: 'loading' });
  assert.deepEqual(
    marketViewOf(run({ type: 'cache-read', cached: null }, { type: 'refresh-started' })),
    { kind: 'loading' },
  );
});

test('shows the cache at once, then the newer fetch', () => {
  const cached = run({ type: 'cache-read', cached: { snapshot: OLDER, savedAt: 'x' } }, { type: 'refresh-started' });
  assert.deepEqual(marketViewOf(cached), { kind: 'board', snapshot: OLDER, notice: null, offline: false });

  const refreshed = marketReducer(cached, { type: 'refresh-succeeded', snapshot: NEWER });
  assert.equal(refreshed.refreshing, false);
  assert.deepEqual(marketViewOf(refreshed), { kind: 'board', snapshot: NEWER, notice: null, offline: false });
});

test('keeps showing the newer snapshot when a fetch returns an older one', () => {
  const state = run(
    { type: 'cache-read', cached: { snapshot: NEWER, savedAt: 'x' } },
    { type: 'refresh-succeeded', snapshot: OLDER },
  );
  assert.equal(state.snapshot, NEWER);
});

test('a cache read that lands after a fetch does not replace newer data', () => {
  const state = run(
    { type: 'refresh-succeeded', snapshot: NEWER },
    { type: 'cache-read', cached: { snapshot: OLDER, savedAt: 'x' } },
  );
  assert.equal(state.snapshot, NEWER);
});

test('a timeout keeps the cached data and reports offline', () => {
  const state = run(
    { type: 'cache-read', cached: { snapshot: OLDER, savedAt: 'x' } },
    { type: 'refresh-started' },
    { type: 'refresh-failed', error: new TimeoutError(10_000) },
  );
  assert.deepEqual(marketViewOf(state), { kind: 'board', snapshot: OLDER, notice: OFFLINE_NOTICE, offline: true });
});

test('a failed refresh after a successful one keeps the fetched data', () => {
  const state = run(
    { type: 'cache-read', cached: null },
    { type: 'refresh-succeeded', snapshot: NEWER },
    { type: 'refresh-failed', error: new NetworkError(new TypeError('Network request failed')) },
  );
  assert.equal(marketViewOf(state).kind, 'board');
  assert.equal(state.snapshot, NEWER);
});

test('a server or data error with saved data says the refresh failed, not offline', () => {
  for (const error of [new HttpStatusError(500), new InvalidMarketDataError('$', 'bad')]) {
    const state = run({ type: 'cache-read', cached: { snapshot: OLDER, savedAt: 'x' } }, { type: 'refresh-failed', error });
    assert.deepEqual(marketViewOf(state), { kind: 'board', snapshot: OLDER, notice: REFRESH_FAILED_NOTICE, offline: false });
  }
});

test('a successful refresh clears the error', () => {
  const state = run(
    { type: 'cache-read', cached: { snapshot: OLDER, savedAt: 'x' } },
    { type: 'refresh-failed', error: new TimeoutError(10_000) },
    { type: 'refresh-succeeded', snapshot: NEWER },
  );
  assert.equal(state.error, null);
  assert.deepEqual(marketViewOf(state), { kind: 'board', snapshot: NEWER, notice: null, offline: false });
});

test('no cache and a failed fetch is an error screen, and a retry shows loading again', () => {
  const failed = run({ type: 'cache-read', cached: null }, { type: 'refresh-started' }, {
    type: 'refresh-failed',
    error: new NetworkError(new TypeError('Failed to fetch')),
  });
  const view = marketViewOf(failed);
  assert.equal(view.kind, 'error');
  assert.ok(view.kind === 'error' && !view.unsupported && /connection/.test(view.message));

  assert.deepEqual(marketViewOf(marketReducer(failed, { type: 'refresh-started' })), { kind: 'loading' });
});

test('an unsupported schema with no cache asks the user to update the app', () => {
  const state = run({ type: 'cache-read', cached: null }, { type: 'refresh-failed', error: new UnsupportedSchemaError(5) });
  assert.deepEqual(marketViewOf(state), { kind: 'error', message: UPDATE_APP_MESSAGE, unsupported: true });
  assert.equal(UPDATE_APP_MESSAGE, "This version of Vade can't read the current data. Update the app.");
});

test('an unsupported schema with saved data keeps it and asks for an update', () => {
  const state = run(
    { type: 'cache-read', cached: { snapshot: OLDER, savedAt: 'x' } },
    { type: 'refresh-failed', error: new UnsupportedSchemaError(5) },
  );
  assert.deepEqual(marketViewOf(state), { kind: 'board', snapshot: OLDER, notice: UPDATE_APP_MESSAGE, offline: false });
});

test('the banner gives the tone, the age and the notice, and one sentence for VoiceOver', () => {
  const fresh = freshnessBannerOf(NEWER, null, new Date('2026-12-02T07:12:00Z'));
  assert.deepEqual(fresh, {
    tone: 'fresh',
    label: 'Up to date',
    age: 'Updated 12 min ago',
    notice: null,
    accessibilityLabel: 'Market data is up to date. Updated 12 min ago.',
  });

  const stale = freshnessBannerOf(OLDER, OFFLINE_NOTICE, new Date('2026-12-02T11:00:00Z'));
  assert.equal(stale.tone, 'stale');
  assert.equal(stale.label, 'Delayed');
  assert.equal(stale.age, 'Updated 20 h ago');
  assert.equal(stale.accessibilityLabel, 'Market data is delayed. Updated 20 h ago. Offline, showing saved data.');

  const closed = freshnessBannerOf(OLDER, null, new Date('2026-12-05T11:00:00Z'));
  assert.equal(closed.label, 'Market closed');
  assert.equal(closed.accessibilityLabel, 'The market is closed. Updated 3 d ago.');
});

// Ties, 304s and a cache read before the first render

test('a late cache-read with the same generated_at keeps the shown object, while a fresh 200 refresh updates it', () => {
  const shown = snapshot('2026-12-02T10:00:00+03:00');
  const same = snapshot('2026-12-02T10:00:00+03:00');
  assert.notStrictEqual(shown, same);

  const cacheAfterFetch = run({ type: 'refresh-succeeded', snapshot: shown }, { type: 'cache-read', cached: { snapshot: same, savedAt: 'x' } });
  assert.strictEqual(cacheAfterFetch.snapshot, shown);
  assert.equal(cacheAfterFetch.cacheRead, true);

  // The same instant written in another offset is also kept when arriving from cache.
  const utc = snapshot('2026-12-02T07:00:00Z');
  assert.strictEqual(marketReducer(cacheAfterFetch, { type: 'cache-read', cached: { snapshot: utc, savedAt: 'x' } }).snapshot, shown);

  // A 200 refresh with the same timestamp (e.g. a corrected republish) updates the shown snapshot.
  const fetchedAfterCache = run({ type: 'cache-read', cached: { snapshot: shown, savedAt: 'x' } }, { type: 'refresh-started' }, {
    type: 'refresh-succeeded',
    snapshot: same,
  });
  assert.strictEqual(fetchedAfterCache.snapshot, same);
  assert.equal(fetchedAfterCache.refreshing, false);
});

test('a strictly newer snapshot replaces the shown one, a strictly older one never does', () => {
  const newer = run({ type: 'cache-read', cached: { snapshot: OLDER, savedAt: 'x' } }, { type: 'refresh-succeeded', snapshot: NEWER });
  assert.strictEqual(newer.snapshot, NEWER);
  const older = marketReducer(newer, { type: 'refresh-succeeded', snapshot: OLDER });
  assert.strictEqual(older.snapshot, NEWER);
});

test('a not-modified refresh keeps the exact snapshot and clears the spinner and the error', () => {
  const refreshing = run({ type: 'cache-read', cached: { snapshot: OLDER, savedAt: 'x' } }, { type: 'refresh-started' });
  const kept = marketReducer(refreshing, { type: 'refresh-not-modified' });
  assert.strictEqual(kept.snapshot, OLDER);
  assert.deepEqual(kept, { snapshot: OLDER, cacheRead: true, refreshing: false, error: null });

  const failed = marketReducer(refreshing, { type: 'refresh-failed', error: new TimeoutError(10_000) });
  const recovered = marketReducer(marketReducer(failed, { type: 'refresh-started' }), { type: 'refresh-not-modified' });
  assert.strictEqual(recovered.snapshot, OLDER);
  assert.equal(recovered.error, null);
  assert.deepEqual(marketViewOf(recovered), { kind: 'board', snapshot: OLDER, notice: null, offline: false });
  // A late error is cleared even without a refresh-started.
  assert.equal(marketReducer(failed, { type: 'refresh-not-modified' }).error, null);
});

test('a not-modified refresh with nothing to change returns the same state object', () => {
  const idle = run({ type: 'cache-read', cached: { snapshot: OLDER, savedAt: 'x' } });
  assert.strictEqual(marketReducer(idle, { type: 'refresh-not-modified' }), idle);
  assert.strictEqual(marketReducer(initialMarketState, { type: 'refresh-not-modified' }), initialMarketState);
});

test('a cache read before the first render is the first state: the board at once, or loading', () => {
  const hydrated = initialLoadStateFrom<typeof OLDER, never>({ snapshot: OLDER, savedAt: '2026-12-01T19:00:00.000Z' });
  assert.deepEqual(hydrated, { snapshot: OLDER, cacheRead: true, refreshing: false, error: null });
  assert.strictEqual(hydrated.snapshot, OLDER);
  assert.deepEqual(marketViewOf(hydrated), { kind: 'board', snapshot: OLDER, notice: null, offline: false });

  const empty: MarketState = initialLoadStateFrom(null);
  assert.deepEqual(empty, { snapshot: null, cacheRead: true, refreshing: false, error: null });
  assert.deepEqual(marketViewOf(empty), { kind: 'loading' });
  // With the cache read, a failed first fetch is the error screen straight away.
  const failed = marketReducer(marketReducer(empty, { type: 'refresh-started' }), {
    type: 'refresh-failed',
    error: new NetworkError(new TypeError('Failed to fetch')),
  });
  assert.equal(marketViewOf(failed).kind, 'error');
  // And a later cache-read of the same copy keeps the hydrated object.
  const reread = marketReducer(hydrated, { type: 'cache-read', cached: { snapshot: snapshot(OLDER.generatedAt), savedAt: 'x' } });
  assert.strictEqual(reread.snapshot, OLDER);
});
