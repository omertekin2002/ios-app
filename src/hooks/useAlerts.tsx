/**
 * The alerts on futures contracts' annual yields and markets' spot prices, read from and saved to
 * the app's store and checked against every market snapshot the app loads, shared by every screen.
 *
 * `AlertsProvider` holds them once, in the root layout under `MarketProvider`: each snapshot
 * `MarketProvider` delivers (the saved copy at launch, a background refresh, pull to refresh, the
 * return to the foreground) is checked with `lib/alerts.ts`, and the new state is saved only when it
 * changed. It never fetches anything itself, and every market's alerts are checked against the same
 * `market.json`. The storage rules live in `data/market/alerts.ts` (reading never throws, a failed
 * write returns `false`, and the app keeps the alerts for the session).
 *
 * Where the store is synchronous (`data/sync-store.ts`: the native store on iOS, `localStorage` on
 * the web) the saved alerts are read while the first render is built, so triggered alerts are on the
 * first frame; elsewhere they are read from AsyncStorage after mounting, and edits made before the
 * read finishes are replayed on top of them. Writes run one at a time, each saving the latest alerts,
 * so the latest edit or removal wins.
 *
 * It also holds the app-wide "Notify me" switch (`useAlertNotify.ts`): after each delivered snapshot is
 * checked, every alert it moved from not past to past (`lib/alert-notifications.ts`) gets one local
 * notification, when the switch is on and the system allows it. Saving or replacing an alert never
 * notifies, and posting never blocks or fails the check or the save. If the save fails after a
 * notification was posted, a later session can see the same crossing again; the notification's id
 * (the alert and the time it was first seen past) is the same, so it replaces the earlier one rather
 * than adding a second.
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import {
  ALERTS_KEY,
  isAlertOn,
  isSpotAlertOn,
  parseAlertsEntry,
  readAlerts,
  removeContractAlert,
  removeSpotAlert,
  saveAlerts,
  setContractAlert,
  setSpotAlert,
  type Alert,
  type AlertSetting,
  type ContractAlert,
  type SpotAlert,
  type SpotAlertSetting,
} from '../data/market/alerts.ts';
import type { MarketSnapshot } from '../data/market/schema.ts';
import { getSyncString, isSyncStoreAvailable, syncAsyncStorageAdapter } from '../data/sync-store';
import { newlyPastAlerts } from '../lib/alert-notifications.ts';
import { evaluateAlerts } from '../lib/alerts.ts';
import { useAlertNotify, type AlertNotify, type UseAlertNotify } from './useAlertNotify.ts';
import { useMarket } from './useMarket.tsx';

type Edit = (alerts: readonly Alert[]) => readonly Alert[];

export type UseAlerts = {
  /** Every saved alert of both kinds, oldest first, with what Vade last saw for it. */
  alerts: readonly Alert[];
  /** The saved alerts have been read (whether or not there were any). */
  loaded: boolean;
  /** The alert on `market` + `symbol`, or `null`. */
  alertFor: (market: string, symbol: string) => ContractAlert | null;
  /** Saves the alert on its contract (replacing one there) and checks it against the loaded snapshot. */
  setAlert: (setting: AlertSetting) => void;
  /** Removes the alert on `market` + `symbol`, if any. */
  removeAlert: (market: string, symbol: string) => void;
  /** The spot alert on `market`, or `null`. */
  spotAlertFor: (market: string) => SpotAlert | null;
  /** Saves the spot alert on its market (replacing one there) and checks it against the loaded snapshot. */
  setSpotAlert: (setting: SpotAlertSetting) => void;
  /** Removes the spot alert on `market`, if any. */
  removeSpotAlert: (market: string) => void;
  /** The app-wide "Notify me" switch. */
  notify: AlertNotify;
};

function useStoredAlerts(snapshot: MarketSnapshot | null, notifier: UseAlertNotify): UseAlerts {
  // Read while rendering where the store allows it; `null` when it must be read after mounting.
  const [initial] = useState<readonly Alert[] | null>(() =>
    isSyncStoreAvailable() ? parseAlertsEntry(getSyncString(ALERTS_KEY)) : null,
  );
  const [alerts, setAlerts] = useState<readonly Alert[]>(initial ?? []);
  const [loaded, setLoaded] = useState(initial !== null);
  // The latest alerts, so an edit saves what it shows without a side effect inside a state updater.
  const current = useRef<readonly Alert[]>(initial ?? []);
  // Edits made before the saved alerts were read; replayed on top of them once they are.
  const pending = useRef<Edit[] | null>(initial === null ? [] : null);
  // The snapshot to check against: the latest one delivered.
  const latest = useRef<MarketSnapshot | null>(snapshot);
  latest.current = snapshot;
  // One write at a time; each saves the alerts as they are when it runs, so the last one is the latest.
  const writes = useRef<Promise<unknown>>(Promise.resolve());
  // The latest poster, so the snapshot effects don't re-run when the switch changes.
  const postRef = useRef(notifier.post);
  postRef.current = notifier.post;

  const show = useCallback((next: readonly Alert[]) => {
    current.current = next;
    setAlerts(next);
  }, []);

  const save = useCallback(() => {
    // A refused write keeps the alerts for this session; they just won't be there after a relaunch.
    writes.current = writes.current.then(() => saveAlerts(syncAsyncStorageAdapter, current.current));
  }, []);

  const checked = useCallback((list: readonly Alert[]) => {
    const snap = latest.current;
    return snap === null ? list : evaluateAlerts(list, snap);
  }, []);

  useEffect(() => {
    if (pending.current === null) return;
    let mounted = true;
    void readAlerts(syncAsyncStorageAdapter).then((stored) => {
      if (!mounted) return;
      const early = pending.current ?? [];
      pending.current = null;
      const edited = early.reduce<readonly Alert[]>((list, edit) => edit(list), stored);
      const next = checked(edited);
      show(next);
      setLoaded(true);
      if (early.length > 0 || next !== edited) save();
      const snap = latest.current;
      if (snap !== null) postRef.current(newlyPastAlerts(edited, next, snap));
    });
    return () => {
      mounted = false;
    };
  }, [checked, save, show]);

  // Every snapshot the market provider delivers is checked once the saved alerts are in.
  useEffect(() => {
    if (snapshot === null || pending.current !== null) return;
    const before = current.current;
    const next = evaluateAlerts(before, snapshot);
    if (next === before) return;
    show(next);
    save();
    // After the state is shown and its save queued; posting runs in the background.
    postRef.current(newlyPastAlerts(before, next, snapshot));
  }, [snapshot, save, show]);

  const edit = useCallback(
    (change: Edit) => {
      if (pending.current !== null) {
        pending.current.push(change);
        show(change(current.current));
        return;
      }
      show(checked(change(current.current)));
      save();
    },
    [checked, save, show],
  );

  const setAlert = useCallback((setting: AlertSetting) => edit((list) => setContractAlert(list, setting)), [edit]);
  const removeAlert = useCallback(
    (market: string, symbol: string) => edit((list) => removeContractAlert(list, market, symbol)),
    [edit],
  );
  const alertFor = useCallback(
    (market: string, symbol: string) =>
      alerts.find((alert): alert is ContractAlert => isAlertOn(alert, market, symbol)) ?? null,
    [alerts],
  );
  const setSpot = useCallback((setting: SpotAlertSetting) => edit((list) => setSpotAlert(list, setting)), [edit]);
  const removeSpot = useCallback((market: string) => edit((list) => removeSpotAlert(list, market)), [edit]);
  const spotAlertFor = useCallback(
    (market: string) => alerts.find((alert): alert is SpotAlert => isSpotAlertOn(alert, market)) ?? null,
    [alerts],
  );

  const { available, on, denied, setOn } = notifier;
  const notify = useMemo<AlertNotify>(() => ({ available, on, denied, setOn }), [available, on, denied, setOn]);

  return useMemo(
    () => ({
      alerts,
      loaded,
      alertFor,
      setAlert,
      removeAlert,
      spotAlertFor,
      setSpotAlert: setSpot,
      removeSpotAlert: removeSpot,
      notify,
    }),
    [alerts, loaded, alertFor, setAlert, removeAlert, spotAlertFor, setSpot, removeSpot, notify],
  );
}

const AlertsContext = createContext<UseAlerts | null>(null);

/** Holds the alerts once for every screen under it; mount it in the root layout under `MarketProvider`. */
export function AlertsProvider({ children }: { children: ReactNode }) {
  const { view } = useMarket();
  const snapshot = view.kind === 'board' ? view.snapshot : null;
  const notifier = useAlertNotify();
  const value = useStoredAlerts(snapshot, notifier);
  return <AlertsContext.Provider value={value}>{children}</AlertsContext.Provider>;
}

/** The shared alerts. Must be called under {@link AlertsProvider}. */
export function useAlerts(): UseAlerts {
  const alerts = useContext(AlertsContext);
  if (alerts === null) throw new Error('useAlerts must be used under <AlertsProvider>');
  return alerts;
}
