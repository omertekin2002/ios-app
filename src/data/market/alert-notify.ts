/**
 * The app-wide "Notify me" switch for alerts, remembered on the device: whether Vade posts a local
 * notification when data it loads while running moves a saved alert past its threshold. Off until the
 * user turns it on.
 *
 * Its own key, separate from the alerts themselves (`vade.alerts.v1`), so turning it on or off never
 * touches the saved alerts, and the alerts' shape can change without misreading it.
 *
 * Storage is injected (AsyncStorage in the app, a Map in tests). Reading never throws: a value that is
 * missing, corrupt, unreadable or of the wrong shape reads as off. Writing never throws either: a
 * refused write returns `false`, and the app keeps the choice for the rest of the session.
 * Whether the system lets Vade notify is a separate question, asked by the app only when the user
 * turns the switch on.
 *
 * Pure module: no React Native imports, so `node --test` can run it directly.
 */

import type { KeyValueStorage } from './cache.ts';

/** Versioned, so a later change to the entry's shape can use a new key instead of misreading. */
export const ALERT_NOTIFY_KEY = 'vade.alerts.notify.v1';

/** What is stored under {@link ALERT_NOTIFY_KEY}, as JSON. */
type NotifyEntry = { notify: boolean };

/**
 * The stored text read as {@link readAlertNotify} reads it: `true` only for an entry whose `notify`
 * is `true`; missing, not JSON, not an object, or anything else reads as off. Never throws.
 */
export function parseAlertNotify(text: string | null): boolean {
  if (text === null) return false;
  try {
    const entry: unknown = JSON.parse(text);
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return false;
    return (entry as Record<string, unknown>).notify === true;
  } catch {
    return false;
  }
}

/** Whether the switch was left on, or `false` when there is no usable entry. Never throws. */
export async function readAlertNotify(storage: KeyValueStorage): Promise<boolean> {
  try {
    return parseAlertNotify(await storage.getItem(ALERT_NOTIFY_KEY));
  } catch {
    return false;
  }
}

/**
 * Remembers the switch. Returns whether it was saved; storage failures are reported as `false`, never
 * thrown: the switch still works for this session, it just won't be remembered after a relaunch.
 */
export async function saveAlertNotify(storage: KeyValueStorage, notify: boolean): Promise<boolean> {
  const entry: NotifyEntry = { notify };
  try {
    await storage.setItem(ALERT_NOTIFY_KEY, JSON.stringify(entry));
    return true;
  } catch {
    return false;
  }
}
