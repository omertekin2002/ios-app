/**
 * A screen reader announcement that waits for its screen to settle: each `changed()` restarts the
 * wait, and only once nothing has changed for `settleMs` is the latest text announced, once. So typing
 * a word into a search field announces its result once, not once per letter.
 *
 * Pure module: no React Native imports, so `node --test` can run it directly (with mocked timers).
 */

/** How long the list has to stay unchanged before its result is announced. */
export const ANNOUNCE_SETTLE_MS = 750;

export type SettledAnnouncer = {
  /** Something changed: restart the wait, then announce whatever `read()` returns at its end. */
  changed(): void;
  /** Drop a pending announcement (the screen is going away). */
  cancel(): void;
};

/**
 * @param read The text to announce, read when the wait ends (so it is the settled result); `null`
 *   announces nothing.
 * @param announce Speaks the text, e.g. `AccessibilityInfo.announceForAccessibility`.
 */
export function createSettledAnnouncer(
  read: () => string | null,
  announce: (text: string) => void,
  settleMs: number = ANNOUNCE_SETTLE_MS,
): SettledAnnouncer {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const cancel = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  return {
    changed() {
      cancel();
      timer = setTimeout(() => {
        timer = null;
        const text = read();
        if (text !== null && text !== '') announce(text);
      }, settleMs);
    },
    cancel,
  };
}
