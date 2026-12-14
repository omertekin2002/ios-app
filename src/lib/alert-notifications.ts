/**
 * Which alerts a loaded snapshot just moved past their threshold, and the local notification Vade
 * posts for each (when the user turned "Notify me" on and the system allows it).
 *
 * Pure module: no React Native imports, so `node --test` can run it directly. It compares the alerts
 * before and after `evaluateAlerts` checked them against one snapshot; it never decides a side itself,
 * so the strict rule ("above 35" means greater than 35) and what counts as a newer snapshot stay in
 * `lib/alerts.ts`. Values are the published ones, written as the Alert sections write them, with the
 * device's separators.
 */

import { SPOT_PRICE_ALERT, type Alert } from '../data/market/alerts.ts';
import type { MarketSnapshot } from '../data/market/schema.ts';
import {
  formatAlertTime,
  formatAlertValue,
  formatPriceThreshold,
  formatSpotAlertValue,
  formatThreshold,
  marketOf,
  spotName,
} from './alerts.ts';
import { alertPathOf } from './alert-path.ts';
import { numberSeparators, type NumberSeparators } from './separators.ts';

/** One notification to post. */
export type AlertNotification = {
  /**
   * Stable for one crossing: the alert's target and the time it was first seen past (`sinceAt`), so
   * posting the same crossing again replaces the notification instead of adding a second one.
   */
  id: string;
  /** e.g. "USDTRYZ2026 annual yield above 35.00%", or "USD/TRY spot above 51.5000". */
  title: string;
  /** e.g. "35.44% in the 14:20 futuresyield data." */
  body: string;
  /**
   * The alert's own screen, which tapping the notification opens: e.g. `/contract/USDTRY/USDTRYZ2026`
   * or `/spot/USDTRY` (see `alert-path.ts`).
   */
  path: string;
};

/** The fixed note under the "Notify me" switch. */
export const NOTIFY_NOTE = 'Vade only notifies when it loads new data while it’s running.';

/** The line under the switch when the system doesn't let Vade notify. */
export const NOTIFY_DENIED = 'Notifications are turned off for Vade in Settings.';

/** What the switch says. */
export const NOTIFY_LABEL = 'Notify me';

/** What an alert is set on, as part of a notification id. */
function targetOf(alert: Alert): string {
  return alert.kind === SPOT_PRICE_ALERT ? `spot:${alert.market}` : `contract:${alert.market}:${alert.symbol}`;
}

/** Whether `a` and `b` are the same alert as the user set it: same target, direction and threshold. */
function sameSetting(a: Alert, b: Alert): boolean {
  return targetOf(a) === targetOf(b) && a.direction === b.direction && a.threshold === b.threshold;
}

/**
 * The notification for `alert`, past its threshold in `snapshot`, e.g. title "USDTRYZ2026 annual
 * yield above 35.00%" and body "35.44% in the 14:20 futuresyield data."; a spot alert's title reads
 * "USD/TRY spot above 51.5000". `null` when the alert has no state on the past side.
 */
export function alertNotificationOf(
  alert: Alert,
  snapshot: MarketSnapshot,
  separators: NumberSeparators = numberSeparators(),
): AlertNotification | null {
  const state = alert.state;
  if (state === null || state.side !== 'past') return null;
  const market = marketOf(snapshot, alert.market);
  let title: string;
  let value: string;
  if (alert.kind === SPOT_PRICE_ALERT) {
    const priceDigits = market?.priceDigits ?? null;
    title = `${spotName(market?.pair ?? alert.market)} ${alert.direction} ${formatPriceThreshold(alert.threshold, priceDigits, separators)}`;
    value = formatSpotAlertValue(state.lastValue, alert.threshold, priceDigits, separators);
  } else {
    title = `${alert.symbol} annual yield ${alert.direction} ${formatThreshold(alert.threshold, separators)}`;
    value = formatAlertValue(state.lastValue, alert.threshold, separators);
  }
  const at = formatAlertTime(state.sinceAt, snapshot.generatedAt);
  return {
    id: `vade.alert:${targetOf(alert)}:${state.sinceAt}`,
    title,
    body: `${value} in the ${at} futuresyield data.`,
    path: alertPathOf(alert),
  };
}

/**
 * The alerts that checking `snapshot` moved from not past to past (`before` → `after`, as
 * `evaluateAlerts(before, snapshot)` returned it), with their notifications, in `after`'s order.
 *
 * None for an alert's first check (no state before), an alert saved or replaced in between (not in
 * `before` with the same direction and threshold), a change to not past, an unchanged state, or a
 * state this snapshot didn't set (a snapshot that isn't newer changes nothing, so nothing notifies).
 */
export function newlyPastAlerts(
  before: readonly Alert[],
  after: readonly Alert[],
  snapshot: MarketSnapshot,
  separators: NumberSeparators = numberSeparators(),
): AlertNotification[] {
  if (before === after) return [];
  const notifications: AlertNotification[] = [];
  for (const alert of after) {
    const state = alert.state;
    if (state === null || state.side !== 'past' || state.snapshotAt !== snapshot.generatedAt) continue;
    const previous = before.find((candidate) => sameSetting(candidate, alert));
    if (previous === undefined || previous.state === null || previous.state.side !== 'notPast') continue;
    const notification = alertNotificationOf(alert, snapshot, separators);
    if (notification !== null) notifications.push(notification);
  }
  return notifications;
}
