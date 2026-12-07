/**
 * One clock for every screen that shows how old its data is ("12 min ago").
 *
 * A module-level store read with `useSyncExternalStore`: one 30-second interval runs while at least
 * one component reads the clock and the app is in the foreground, so a tick re-renders only the
 * components that read the time (the freshness banners), not a provider and every screen under it.
 * It pauses in the background and reads the time again as soon as the app is active. `bumpNow()`
 * reads it again too, for a provider whose refresh just ended.
 *
 * The time always comes from `Date.now()` when the clock changes or is first read, never from module
 * load, so a test clock set before the page runs (Playwright's `page.clock`) is the one shown.
 */

import { useSyncExternalStore } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

/** How often the shown age is recomputed while the app is in the foreground. */
export const NOW_TICK_MS = 30_000;

/**
 * While nobody reads the clock nothing keeps it ticking, so the next read takes the time afresh once
 * the kept value is this old. Short enough that a screen opened later never shows an old age, long
 * enough that every read in one render returns the same value, as React requires.
 */
const IDLE_REREAD_MS = 1_000;

type Listener = () => void;

const listeners = new Set<Listener>();
/** The time the readers show, in ms since the epoch; `null` until first read. */
let current: number | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let appStateSubscription: { remove(): void } | null = null;
let foreground = true;

function readClock(): number {
  current = Date.now();
  return current;
}

function emit(): void {
  readClock();
  // A copy, so a reader that unsubscribes while being told doesn't skip the next one.
  for (const listener of [...listeners]) listener();
}

function startTicking(): void {
  if (timer === null) timer = setInterval(emit, NOW_TICK_MS);
}

function stopTicking(): void {
  if (timer === null) return;
  clearInterval(timer);
  timer = null;
}

/** Whether the app is in the foreground; `true` where AppState can't tell (the web without a DOM). */
function isForeground(): boolean {
  try {
    return AppState.currentState !== 'background';
  } catch {
    return true;
  }
}

function onAppStateChange(next: AppStateStatus): void {
  if (next === 'active') {
    if (foreground) return;
    foreground = true;
    // Back from the background: show the time now, then tick a full interval from here.
    emit();
    stopTicking();
    if (listeners.size > 0) startTicking();
  } else if (next === 'background') {
    foreground = false;
    stopTicking();
  }
}

function listenToAppState(): { remove(): void } | null {
  try {
    if (typeof AppState?.addEventListener !== 'function') return null;
    // react-native-web returns nothing when the page has no visibility API.
    return AppState.addEventListener('change', onAppStateChange) ?? null;
  } catch {
    return null;
  }
}

/**
 * Calls `listener` each time the clock changes, from the first reader on; returns the unsubscribe.
 * The interval and the AppState listener run only while at least one listener is subscribed.
 */
export function subscribeNow(listener: Listener): () => void {
  listeners.add(listener);
  if (listeners.size === 1) {
    foreground = isForeground();
    appStateSubscription ??= listenToAppState();
    if (foreground) startTicking();
  }
  return () => {
    if (!listeners.delete(listener) || listeners.size > 0) return;
    stopTicking();
    appStateSubscription?.remove();
    appStateSubscription = null;
  };
}

/**
 * The time the readers show, in ms since the epoch: the same value until the clock next changes, so
 * React can compare it between renders. Read afresh when nobody has kept it ticking.
 */
export function getNow(): number {
  if (current === null) return readClock();
  // `abs`: a clock set back (by the user, or a test) must not keep a time from the future.
  if (listeners.size === 0 && Math.abs(Date.now() - current) >= IDLE_REREAD_MS) return readClock();
  return current;
}

/**
 * The shared clock, in ms since the epoch: re-renders the caller every 30 seconds in the
 * foreground, at once on returning to it, and on {@link bumpNow}.
 */
export function useNow(): number {
  return useSyncExternalStore(subscribeNow, getNow, getNow);
}

/**
 * Reads the time again and re-renders every reader, e.g. when a refresh ends, so the shown age is
 * computed for the moment the data changed. Call it from an effect or an event handler, not while
 * rendering.
 */
export function bumpNow(): void {
  emit();
}
