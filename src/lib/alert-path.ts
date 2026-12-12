/**
 * The screen an alert's notification opens when tapped, and the check a tapped notification's path
 * must pass before the app navigates to it.
 *
 * Pure module with no imports at run time, so `node --test` runs it and the iOS shell can load it at
 * launch without pulling in the alerts code. `modules/vade-native/ios/VadeNotifications.swift`
 * (`alertPath`) applies the same rule before it hands a tap to JavaScript: change them together.
 */

import type { Alert } from '../data/market/alerts.ts';

/**
 * The alert's own screen: `/contract/<MARKET>/<SYMBOL>` for a contract alert, `/spot/<MARKET>` for a
 * spot alert, each segment URL-encoded. A segment that needed encoding fails {@link isAlertPath}, so
 * tapping that notification only opens the app.
 */
export function alertPathOf(alert: Alert): string {
  const market = encodeURIComponent(alert.market);
  return alert.kind === 'spot-price' ? `/spot/${market}` : `/contract/${market}/${encodeURIComponent(alert.symbol)}`;
}

/** At most this many characters in one segment. */
export const MAX_SEGMENT_LENGTH = 32;

/** ASCII letters, digits, `.`, `_` and `-`, 1 to 32 of them, and not only dots (`.` or `..`). */
const SEGMENT = /^(?!\.+$)[A-Za-z0-9._-]{1,32}$/;

/**
 * Whether `value` is a path a tapped notification may open: exactly `/contract/<market>/<symbol>` or
 * `/spot/<market>`, each segment as {@link SEGMENT} allows. Anything else (not a string, empty, a
 * missing or extra segment, an unknown first segment, `..`, an encoded or other character, a segment
 * over 32 characters, a query or a fragment) is refused, and the tap just opens the app.
 */
export function isAlertPath(value: unknown): value is string {
  if (typeof value !== 'string' || !value.startsWith('/')) return false;
  const [kind, ...segments] = value.slice(1).split('/');
  const expected = kind === 'contract' ? 2 : kind === 'spot' ? 1 : -1;
  return segments.length === expected && segments.every((segment) => SEGMENT.test(segment));
}
