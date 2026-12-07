import { useFocusEffect } from '../nav';
import { useCallback, useEffect, useLayoutEffect, useRef, type DependencyList } from 'react';
import { AccessibilityInfo } from 'react-native';

import { createSettledAnnouncer, type SettledAnnouncer } from '../lib/announcer.ts';

/**
 * Speaks a screen's result once it settles after one of `changes` changes, e.g. the Funds tab's
 * "12 of 1,078 funds" after a search, never on first render. On iOS it queues behind what VoiceOver
 * is saying (the letter just typed, the chip just tapped) instead of cutting it off.
 * `announceForAccessibility` does nothing on the web, where the result's `aria-live` region speaks.
 *
 * Only while the screen is focused: the Funds tab stays mounted under a fund's screen and behind the
 * other tab, so leaving it drops a pending announcement rather than speaking it over the next screen.
 *
 * Refs are only written in effects, never while rendering, so a render React throws away (or runs
 * twice) can't leave behind text that was never on screen.
 */
export function useResultsAnnouncement(text: string | null, changes: DependencyList): void {
  const latest = useRef(text);
  const focused = useRef(false);
  const announcer = useRef<SettledAnnouncer | null>(null);
  // Compared by value rather than skipping the first run, so a repeated mount effect (React's
  // StrictMode) announces nothing either.
  const previous = useRef(changes);

  // The text is read when the wait ends; kept as of the last commit, before any effect below runs.
  useLayoutEffect(() => {
    latest.current = text;
  }, [text]);

  useEffect(() => {
    const created = createSettledAnnouncer(() => (focused.current ? latest.current : null), announce);
    announcer.current = created;
    return () => {
      created.cancel();
      announcer.current = null;
    };
  }, []);

  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      return () => {
        focused.current = false;
        announcer.current?.cancel();
      };
    }, []),
  );

  useEffect(() => {
    if (sameChanges(previous.current, changes)) return;
    previous.current = changes;
    announcer.current?.changed();
    // Only the caller's `changes` restart the wait; the text is read when it ends.
  }, changes);
}

function sameChanges(a: DependencyList, b: DependencyList): boolean {
  return a.length === b.length && a.every((value, i) => Object.is(value, b[i]));
}

function announce(text: string): void {
  if (typeof AccessibilityInfo.announceForAccessibilityWithOptions === 'function') {
    AccessibilityInfo.announceForAccessibilityWithOptions(text, { queue: true });
  } else {
    AccessibilityInfo.announceForAccessibility(text);
  }
}
