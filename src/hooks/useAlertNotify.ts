/**
 * The alerts' app-wide "Notify me" switch: whether the user turned it on (saved under
 * `vade.alerts.notify.v1`), whether the system lets Vade notify, and posting the notifications for
 * alerts a loaded snapshot just moved past their threshold. Used once, by `AlertsProvider`, which
 * shares it with every Alert section.
 *
 * - The app never asks for permission on its own: only turning the switch on does, and only while the
 *   system hasn't been asked yet. Reading the permission (at mount, on each return to the foreground,
 *   before posting) never prompts.
 * - The switch shows on only while the user's choice is on and the system allows notifications. When
 *   the system refuses, it shows off with a line pointing to Settings; the user's choice is kept, so
 *   allowing Vade again in Settings brings the switch back on.
 * - A refused write keeps the choice for the session (it just won't be there after a relaunch).
 * - Posting never throws and never blocks anything: each post runs in the background and a failed one
 *   is dropped.
 *
 * Notifications go through `vadeNotifications` from `modules/vade-native` (the native module on iOS,
 * the browser's `Notification` API on the web build). Where there is neither, the switch is hidden.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { vadeNotifications, type NotificationPermissionStatus } from '../../modules/vade-native/src/index';
import { ALERT_NOTIFY_KEY, parseAlertNotify, readAlertNotify, saveAlertNotify } from '../data/market/alert-notify.ts';
import { getSyncString, isSyncStoreAvailable, syncAsyncStorageAdapter } from '../data/sync-store';
import type { AlertNotification } from '../lib/alert-notifications.ts';

export type AlertNotify = {
  /** Whether notifications can be posted here at all; the switch is hidden when not. */
  available: boolean;
  /** What the switch shows: on while the user's choice is on and the system allows it (or is being asked). */
  on: boolean;
  /** The system refuses Vade's notifications: show the line pointing to Settings. */
  denied: boolean;
  /** Turns the switch on (asking for permission if not asked yet) or off. */
  setOn: (on: boolean) => void;
};

export type UseAlertNotify = AlertNotify & {
  /** Posts `notifications` when the switch is on and the system allows it; otherwise does nothing. */
  post: (notifications: readonly AlertNotification[]) => void;
};

export function useAlertNotify(): UseAlertNotify {
  const api = vadeNotifications;
  // Read while rendering where the store allows it; `null` until read otherwise.
  const [chosen, setChosen] = useState<boolean | null>(() =>
    isSyncStoreAvailable() ? parseAlertNotify(getSyncString(ALERT_NOTIFY_KEY)) : null,
  );
  // `null` until first read.
  const [permission, setPermission] = useState<NotificationPermissionStatus | null>(null);
  // The system prompt (or the read before it) is under way.
  const [asking, setAsking] = useState(false);
  const chosenRef = useRef(chosen);
  chosenRef.current = chosen;
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // The stored choice, where it couldn't be read while rendering; a choice made meanwhile wins.
  useEffect(() => {
    if (chosenRef.current !== null) return;
    void readAlertNotify(syncAsyncStorageAdapter).then((stored) => {
      if (mounted.current) setChosen((current) => current ?? stored);
    });
  }, []);

  // What the system allows, read at mount and again on each return to the foreground (the user may
  // have changed it in Settings). Never prompts.
  useEffect(() => {
    if (api === null) return;
    const refresh = () => {
      void api.getPermission().then((status) => {
        if (mounted.current) setPermission(status);
      });
    };
    refresh();
    let subscription: { remove(): void } | null = null;
    try {
      subscription = AppState.addEventListener('change', (next) => {
        if (next === 'active') refresh();
      });
    } catch {
      subscription = null;
    }
    return () => subscription?.remove();
  }, [api]);

  // Bumped by every toggle, so only the latest one applies: turning the switch off while the
  // permission request is still open isn't undone when that request comes back granted.
  const toggles = useRef(0);

  const setOn = useCallback(
    (on: boolean) => {
      toggles.current += 1;
      const toggle = toggles.current;
      if (!on || api === null) {
        setAsking(false);
        setChosen(false);
        void saveAlertNotify(syncAsyncStorageAdapter, false);
        return;
      }
      setAsking(true);
      void (async () => {
        let status = await api.getPermission();
        if (status === 'undetermined') status = await api.requestPermission();
        if (!mounted.current) return;
        // What the system answered stands either way; the choice only if no later toggle replaced it.
        setPermission(status);
        if (toggle !== toggles.current) return;
        const granted = status === 'granted';
        setAsking(false);
        setChosen(granted);
        void saveAlertNotify(syncAsyncStorageAdapter, granted);
      })();
    },
    [api],
  );

  const post = useCallback(
    (notifications: readonly AlertNotification[]) => {
      if (api === null || notifications.length === 0 || chosenRef.current !== true) return;
      void (async () => {
        // Checked again at each post: the user may have turned notifications off in Settings.
        const status = await api.getPermission();
        if (mounted.current) setPermission(status);
        if (status !== 'granted' || chosenRef.current !== true) return;
        for (const notification of notifications) {
          await api.post(notification.id, notification.title, notification.body, notification.path);
        }
      })().catch(() => undefined);
    },
    [api],
  );

  return useMemo(
    () => ({
      available: api !== null,
      on: asking || (chosen === true && permission === 'granted'),
      denied: !asking && permission === 'denied',
      setOn,
      post,
    }),
    [api, asking, chosen, permission, setOn, post],
  );
}
