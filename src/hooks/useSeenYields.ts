/**
 * The baseline a board row's "was" yield is compared against: the shown market's yields as the
 * board last showed them before this visit, read from and saved to the app's store under
 * `vade.board.seen.v1` (`data/market/seen-yields.ts`).
 *
 * A visit starts at launch and on each return to the foreground from the background. The first
 * time a market is shown on the board in a visit, its stored entry is latched as the visit's
 * baseline, and the market's current yields are saved straight after. Every later snapshot of that
 * market shown in the same visit (a background refresh, a pull to refresh) is compared against the
 * same baseline and saved as it is shown. So the cached snapshot that shows first matches what was
 * saved last time and marks nothing, a newer file marks only the yields that moved, and a relaunch
 * or return never replays an old difference. Only markets shown on the board are latched or saved,
 * and only while the board is focused and the app isn't in the background: a refresh that lands
 * while a detail screen is pushed over the board (it stays mounted underneath), or while the app is
 * in the background, is saved only once the user sees it on the board.
 *
 * Where the store is synchronous (`data/sync-store.ts`: the native store on iOS, `localStorage` on
 * the web) the baseline is latched while the first render with the market is built, so a marked row
 * shows on the first frame; elsewhere it is read from AsyncStorage after mounting.
 *
 * The visit and its baselines are kept for the whole process, outside React, so they don't depend
 * on the board screen staying mounted.
 */

import { useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { useIsFocused } from '../nav';

import type { Market } from '../data/market/schema.ts';
import {
  parseSeenYields,
  readSeenYields,
  saveSeenMarket,
  seenMarketIn,
  seenMarketOf,
  SEEN_YIELDS_KEY,
  type SeenMarket,
} from '../data/market/seen-yields.ts';
import { getSyncString, isSyncStoreAvailable, syncAsyncStorageAdapter } from '../data/sync-store';

/** Each market's baseline latched in this visit; `null` when nothing was stored for it. */
let baselines = new Map<string, SeenMarket | null>();
/** Bumped whenever a visit starts or a baseline is latched after an asynchronous read. */
let version = 0;
const listeners = new Set<() => void>();
let watchingAppState = false;
/**
 * Whether the app is in the background, where nothing it shows is seen: a refresh that finishes
 * then is neither latched nor saved. Cleared when it comes back, which starts a new visit.
 */
let inBackground = AppState.currentState === 'background';
/**
 * The reads and saves, one after another, so an asynchronous read always comes before the save it
 * guards and two saves never interleave. Neither step rejects.
 */
let queue: Promise<void> = Promise.resolve();

function emit(): void {
  version += 1;
  for (const listener of [...listeners]) listener();
}

/** Starts a new visit: every market's baseline is latched again the next time it's shown. */
function startVisit(): void {
  baselines = new Map();
  emit();
}

/**
 * Into the background: nothing is seen until the app is back. Back from it, as `useMarket` tells
 * it: a new visit. Watched once per process.
 */
function watchAppState(): void {
  if (watchingAppState) return;
  watchingAppState = true;
  AppState.addEventListener('change', (next) => {
    if (next === 'background') {
      if (inBackground) return;
      inBackground = true;
      emit();
    } else if (next === 'active' && inBackground) {
      inBackground = false;
      startVisit();
    }
  });
}

function subscribe(listener: () => void): () => void {
  watchAppState();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const getVersion = () => version;

/** Latches `key`'s baseline for this visit unless it already is; the first one latched wins. */
function latch(key: string, entry: SeenMarket | null): void {
  if (!baselines.has(key)) baselines.set(key, entry);
}

/**
 * `key`'s baseline for this visit, latching it from the synchronous store if it isn't yet and
 * `latchNow` allows it. `undefined` while it isn't latched.
 */
function baselineOf(key: string, latchNow = true): SeenMarket | null | undefined {
  if (latchNow && !baselines.has(key) && isSyncStoreAvailable()) {
    latch(key, seenMarketIn(parseSeenYields(getSyncString(SEEN_YIELDS_KEY)), key));
  }
  return baselines.get(key);
}

/**
 * The visit's baseline for `market` (the board's shown market, `null` while none is), or `null`
 * when there is none yet: nothing was stored for it, it is still being read, or the board hasn't
 * been focused with the market since the visit started. Saves the market's yields each time a new
 * snapshot of it (`generatedAt`) is shown while the board is focused.
 */
export function useSeenYields(market: Market | null, generatedAt: string | null): SeenMarket | null {
  const visit = useSyncExternalStore(subscribe, getVersion, getVersion);
  // Under a pushed screen, or with the app in the background, the board still renders, but the
  // user doesn't see it. `visit` changes whenever `inBackground` does.
  const focused = useIsFocused() && !inBackground;
  const key = market?.key ?? null;
  const baseline = key === null ? null : baselineOf(key, focused);

  useEffect(() => {
    if (!focused || inBackground || market === null || generatedAt === null) return;
    const { key: marketKey } = market;
    const entry = seenMarketOf(market, generatedAt);
    queue = queue.then(async () => {
      // Backgrounded while queued: what is on screen now isn't seen.
      if (inBackground) return;
      if (baselineOf(marketKey) === undefined) {
        // Read before the first save of the visit, so the baseline is what the last visit saw.
        latch(marketKey, seenMarketIn(await readSeenYields(syncAsyncStorageAdapter), marketKey));
        emit();
      }
      // A refused write changes nothing on screen: the rows keep this visit's baseline.
      await saveSeenMarket(syncAsyncStorageAdapter, marketKey, entry);
    });
    // `visit` restarts the save after a return, so the new visit's latch comes first.
  }, [focused, market, generatedAt, visit]);

  return baseline ?? null;
}
