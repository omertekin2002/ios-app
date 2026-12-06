/**
 * Alerts on futures contracts' annual yields and on markets' spot prices: reading the threshold the
 * user types, checking each loaded snapshot against the saved alerts, and the text the contract and
 * spot screens' Alert sections, the board's spot alert button and the board's Alerts section show and
 * speak.
 *
 * Pure module: no React Native imports, so `node --test` can run it directly. The published value (a
 * contract's annual yield, or a market's spot `last`) is compared as is with the threshold, strictly
 * ("above 35" means greater than 35, "below" less than 35; exactly 35 has passed neither). Nothing is
 * recalculated or interpolated: Vade only knows what each snapshot it loads says.
 *
 * Yields are written as the board writes them (two decimals and `%`); spot prices in their market's
 * `price_digits`. A spot alert's text takes those digits as `priceDigits`; `null` (the market isn't in
 * the current file) writes the threshold's own decimals, at least two.
 */

import {
  CONTRACT_YIELD_ALERT,
  SPOT_PRICE_ALERT,
  type Alert,
  type AlertDirection,
  type AlertSide,
  type AlertState,
  type SpotAlert,
} from '../data/market/alerts.ts';
import type { Market, MarketSnapshot } from '../data/market/schema.ts';
import { formatPercent, formatPrice } from './format.ts';
import { formatChartDate } from './price-chart.ts';
import { numberSeparators, type NumberSeparators } from './separators.ts';

/** The contract screen's section heading. */
export const ALERT_HEADING = 'Alert';

/** The board's section heading, above the alerts past their threshold. */
export const ALERTS_HEADING = 'Alerts';

/** The status line before any snapshot listing the contract with a published yield was checked. */
export const NOT_CHECKED_YET = 'Not checked yet.';

/** The fixed note under the status. */
export const ALERT_NOTE = "Vade checks only the data it loads, so a move that reverses between checks isn't seen.";

/** What the Above/Below segments say, and what VoiceOver calls them. */
export const DIRECTION_LABELS: Readonly<Record<AlertDirection, string>> = { above: 'Above', below: 'Below' };
export const DIRECTION_ACCESSIBILITY_LABELS: Readonly<Record<AlertDirection, string>> = {
  above: 'Alert when the annual yield is above the threshold',
  below: 'Alert when the annual yield is below the threshold',
};
/** What VoiceOver calls the Above/Below segments on the spot screen. */
export const SPOT_DIRECTION_ACCESSIBILITY_LABELS: Readonly<Record<AlertDirection, string>> = {
  above: 'Alert when the spot price is above the threshold',
  below: 'Alert when the spot price is below the threshold',
};

/** What a threshold is: a contract's annual yield in percent, or a market's spot price. */
export type ThresholdUnit = 'yield' | 'price';

/** At most this many decimal places in a threshold. */
export const MAX_THRESHOLD_DECIMALS = 6;

/** At most this many decimal places when a published value needs more digits to show its side. */
const MAX_VALUE_DECIMALS = 10;

// ---------------------------------------------------------------------------------------------
// The threshold the user types
// ---------------------------------------------------------------------------------------------

export type ThresholdParse = { ok: true; value: number } | { ok: false; reason: string };

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** e.g. "35.5" with `.` decimals, "35,5" with `,` (a spot price: "51.5", "51,5"). */
export function thresholdExample(unit: ThresholdUnit = 'yield', separators: NumberSeparators = numberSeparators()): string {
  return `${unit === 'price' ? 51 : 35}${separators.decimal}5`;
}

/**
 * Reads a threshold as the user typed it, with the device's separators: `35,5` with a Turkish region
 * and `35.5` with en-US both give 35.5. A leading minus and grouping in the right places (`1.000,5`)
 * are accepted, and for an annual yield (`unit` `yield`, in percent) a trailing `%`. Empty,
 * non-numeric or ambiguous input (a grouping separator in the wrong place, such as `35.5` with a
 * Turkish region, or two decimal separators) is rejected with the reason to show, which for a spot
 * price (`unit` `price`) asks for a price.
 */
export function parseThreshold(
  text: string,
  separators: NumberSeparators = numberSeparators(),
  unit: ThresholdUnit = 'yield',
): ThresholdParse {
  const example = (seps: NumberSeparators) => thresholdExample(unit, seps);
  const trimmed = unit === 'yield' ? text.trim().replace(/\s*%$/, '').trim() : text.trim();
  if (trimmed === '') {
    const what = unit === 'yield' ? 'an annual yield in percent' : 'a spot price';
    return { ok: false, reason: `Enter ${what}, e.g. ${example(separators)}.` };
  }
  const { decimal, grouping } = separators;
  // A grouping separator that is a space (as in some regions) also accepts a plain or no-break space.
  const group = grouping.trim() === '' ? '[\\s\\u00A0\\u202F]' : escape(grouping);
  const digits = '\\d+';
  const grouped = `\\d{1,3}(?:${group}\\d{3})+`;
  const pattern = new RegExp(`^([-−]?)(${grouped}|${digits})?(?:${escape(decimal)}(\\d+))?$`, 'u');
  const match = pattern.exec(trimmed);
  if (match === null || (match[2] === undefined && match[3] === undefined)) {
    // Digits and separators, just not in an order that reads one way only: say how to write it.
    const numberLike = new RegExp(`^[-−]?[\\d.,\\s\\u00A0\\u202F${escape(decimal)}${escape(grouping)}]+$`, 'u');
    if (numberLike.test(trimmed) && /\d/.test(trimmed)) {
      return { ok: false, reason: `Write decimals with “${decimal}”, e.g. ${example(separators)}.` };
    }
    return { ok: false, reason: `Enter a number, e.g. ${example(separators)}.` };
  }
  const [, sign, whole = '0', fraction = ''] = match;
  if (fraction.length > MAX_THRESHOLD_DECIMALS) {
    return { ok: false, reason: `Use at most ${MAX_THRESHOLD_DECIMALS} decimal places.` };
  }
  const value = Number(`${sign === '' ? '' : '-'}${whole.replace(/\D/g, '')}.${fraction === '' ? '0' : fraction}`);
  if (!Number.isFinite(value)) return { ok: false, reason: `Enter a number, e.g. ${example(separators)}.` };
  return { ok: true, value: Object.is(value, -0) ? 0 : value };
}

/** How many decimal places `value` needs (up to {@link MAX_THRESHOLD_DECIMALS}). */
function decimalsOf(value: number): number {
  for (let digits = 0; digits < MAX_THRESHOLD_DECIMALS; digits += 1) {
    if (Number(value.toFixed(digits)) === value) return digits;
  }
  return MAX_THRESHOLD_DECIMALS;
}

/** The number of decimals a threshold is written with: two, as the board writes yields, or more if typed. */
function thresholdDigits(threshold: number): number {
  return Math.max(2, decimalsOf(threshold));
}

/** A threshold as the board writes yields, e.g. "35.00%", "35,50%", or "35.4354%" when typed so. */
export function formatThreshold(threshold: number, separators: NumberSeparators = numberSeparators()): string {
  return formatPercent(threshold, thresholdDigits(threshold), separators);
}

/** A saved threshold as the field shows it for editing: no grouping and no `%`, e.g. "35,5". */
export function thresholdInputText(threshold: number, separators: NumberSeparators = numberSeparators()): string {
  const text = threshold.toFixed(decimalsOf(threshold));
  return text.replace('.', separators.decimal);
}

/**
 * `value` written with `format` at `digits` decimals, or more when it would otherwise read the same as
 * `threshold` without being equal to it.
 */
function formatAgainst(
  value: number,
  threshold: number,
  digits: number,
  format: (value: number, digits: number) => string,
): string {
  let shown = digits;
  while (value !== threshold && shown < MAX_VALUE_DECIMALS && format(value, shown) === format(threshold, shown)) {
    shown += 1;
  }
  return format(value, shown);
}

/**
 * A published yield next to `threshold`: as the board writes yields ("35.44%"), or with as many digits
 * as the threshold has when it has more, and more still when it would otherwise read the same as the
 * threshold without being equal to it, so the result is explained, e.g. "35.435%" against "35.44%".
 */
export function formatAlertValue(
  value: number,
  threshold: number,
  separators: NumberSeparators = numberSeparators(),
): string {
  return formatAgainst(value, threshold, thresholdDigits(threshold), (v, digits) => formatPercent(v, digits, separators));
}

/**
 * The decimals a spot price threshold is written with: the market's `price_digits`, or more if typed
 * with more. With no `price_digits` (a market the file doesn't list), the threshold's own, at least two.
 */
function priceThresholdDigits(threshold: number, priceDigits: number | null): number {
  return Math.max(priceDigits ?? 2, decimalsOf(threshold));
}

/** A spot price threshold as the board writes the market's prices, e.g. "51.0000", "5.900,00", "51.12345". */
export function formatPriceThreshold(
  threshold: number,
  priceDigits: number | null,
  separators: NumberSeparators = numberSeparators(),
): string {
  return formatPrice(threshold, priceThresholdDigits(threshold, priceDigits), separators);
}

/**
 * A published spot price next to `threshold`, by the same rule as {@link formatAlertValue}: in the
 * market's `price_digits` ("51.2345"), with as many digits as the threshold has when it has more, and
 * more still when it would otherwise read the same as the threshold, e.g. "50.99996" against "51.0000".
 */
export function formatSpotAlertValue(
  value: number,
  threshold: number,
  priceDigits: number | null,
  separators: NumberSeparators = numberSeparators(),
): string {
  return formatAgainst(value, threshold, priceThresholdDigits(threshold, priceDigits), (v, digits) =>
    formatPrice(v, digits, separators),
  );
}

// ---------------------------------------------------------------------------------------------
// Checking snapshots
// ---------------------------------------------------------------------------------------------

/** Whether `value` is past `threshold` in `direction`, strictly: exactly at it is not past. */
export function isPast(direction: AlertDirection, threshold: number, value: number): boolean {
  return direction === 'above' ? value > threshold : value < threshold;
}

/** The market `key` in `snapshot`, or `null` when the file doesn't list it. */
export function marketOf(snapshot: MarketSnapshot, key: string): Market | null {
  if (!Object.prototype.hasOwnProperty.call(snapshot.markets, key)) return null;
  return snapshot.markets[key] ?? null;
}

/**
 * The published value `alert` watches in `snapshot` and its time (the contract's or spot's
 * `updated_at`, else the snapshot's `generated_at`), or `null` when the file doesn't list its contract
 * or market, or publishes no finite value for it.
 */
function observedValueOf(alert: Alert, snapshot: MarketSnapshot): { value: number; at: string } | null {
  const market = marketOf(snapshot, alert.market);
  if (market === null) return null;
  if (alert.kind === SPOT_PRICE_ALERT) {
    const value = market.spot.last;
    if (typeof value !== 'number' || !Number.isFinite(value)) return null;
    return { value, at: market.spot.updatedAt ?? snapshot.generatedAt };
  }
  if (alert.kind !== CONTRACT_YIELD_ALERT) return null;
  const contract = market.contracts.find((candidate) => candidate.symbol === alert.symbol);
  const value = contract?.annualizedYieldPercent ?? null;
  if (contract === undefined || value === null || !Number.isFinite(value)) return null;
  return { value, at: contract.updatedAt ?? snapshot.generatedAt };
}

/**
 * `alert` checked against `snapshot`. The same object comes back when nothing changes: a contract or
 * market the snapshot doesn't list, a `null` (or non-finite) value, a snapshot not newer than the
 * last one that changed the state (by `generated_at`), or the same value at the same time on the same
 * side. A side change is recorded with both ends only when the new value's time is after the last
 * one read; otherwise only the new side is.
 */
export function evaluateAlert<A extends Alert>(alert: A, snapshot: MarketSnapshot): A {
  const observed = observedValueOf(alert, snapshot);
  if (observed === null) return alert;
  const { value, at } = observed;
  const previous = alert.state;
  const generatedAt = Date.parse(snapshot.generatedAt);
  if (previous !== null && !(generatedAt > Date.parse(previous.snapshotAt))) return alert;

  const side: AlertSide = isPast(alert.direction, alert.threshold, value) ? 'past' : 'notPast';
  let state: AlertState;
  if (previous === null) {
    state = { side, sinceAt: at, lastCheckedAt: at, lastValue: value, snapshotAt: snapshot.generatedAt };
  } else if (previous.side === side) {
    if (previous.lastCheckedAt === at && previous.lastValue === value) return alert;
    state = { ...previous, lastCheckedAt: at, lastValue: value, snapshotAt: snapshot.generatedAt };
  } else if (Date.parse(at) > Date.parse(previous.lastCheckedAt)) {
    state = {
      side,
      sinceAt: at,
      previousSideSince: previous.sinceAt,
      previousSideUntil: previous.lastCheckedAt,
      lastCheckedAt: at,
      lastValue: value,
      snapshotAt: snapshot.generatedAt,
    };
  } else {
    // A newer file whose value is published at the same or an earlier time than the last one read
    // (e.g. a spot quote aligned to an earlier bar): the new side is recorded as published, without
    // a side change between two times that don't run forward.
    state = { side, sinceAt: at, lastCheckedAt: at, lastValue: value, snapshotAt: snapshot.generatedAt };
  }
  return { ...alert, state };
}

/**
 * Every alert checked against `snapshot` (each market's alerts against the same file). The same
 * array comes back when nothing changed, so the caller saves only on a change.
 */
export function evaluateAlerts<A extends Alert>(alerts: readonly A[], snapshot: MarketSnapshot): readonly A[] {
  let changed = false;
  const next = alerts.map((alert) => {
    const checked = evaluateAlert(alert, snapshot);
    if (checked !== alert) changed = true;
    return checked;
  });
  return changed ? next : alerts;
}

// ---------------------------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------------------------

const TIME = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/;

/**
 * A published time as written in its own offset: "14:20" when it falls on the same date as
 * `reference` (the snapshot's `generated_at`), else with its date, "1 Dec 2026 18:09". Anything else
 * is returned unchanged.
 */
export function formatAlertTime(at: string, reference: string): string {
  const match = TIME.exec(at);
  if (match === null) return at;
  const [, date = '', time = ''] = match;
  const referenceDate = TIME.exec(reference)?.[1];
  return date === referenceDate ? time : `${formatChartDate(date)} ${time}`;
}

/** What a condition needs: the direction, the threshold, and the kind (a contract yield when absent). */
type Condition = { kind?: Alert['kind']; direction: AlertDirection; threshold: number };

/**
 * e.g. "above 35.00%" on a contract's yield, or "above 51.0000" on a spot price, written in
 * `priceDigits` (the market's `price_digits`; ignored for a yield).
 */
export function conditionText(alert: Condition, priceDigits: number | null = null): string {
  const threshold =
    alert.kind === SPOT_PRICE_ALERT
      ? formatPriceThreshold(alert.threshold, priceDigits)
      : formatThreshold(alert.threshold);
  return `${alert.direction} ${threshold}`;
}

/** A value `alert` read, written next to its threshold (see {@link formatAlertValue}). */
function valueText(alert: Alert, value: number, priceDigits: number | null): string {
  return alert.kind === SPOT_PRICE_ALERT
    ? formatSpotAlertValue(value, alert.threshold, priceDigits)
    : formatAlertValue(value, alert.threshold);
}

function capitalized(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** e.g. "Above 35.00%" when past, "Not above 35.00%" when not. */
function sideText(alert: Alert, side: AlertSide, priceDigits: number | null): string {
  const condition = conditionText(alert, priceDigits);
  return side === 'past' ? capitalized(condition) : `Not ${condition}`;
}

/** e.g. "above" when past, "not above" when not. */
function sideWord(alert: Alert, side: AlertSide): string {
  return side === 'past' ? alert.direction : `not ${alert.direction}`;
}

/**
 * The contract or spot screen's status lines for `alert`, its times written against `reference` (the
 * current snapshot's `generated_at`) and a spot alert's prices in `priceDigits`, e.g.
 * - "Above 35.00% since 11:20." and "Last checked 14:20 at 35.44%." (a spot: "Above 51.0000 since
 *   11:20." and "Last checked 14:20 at 51.2345.");
 * - after the value moved back between two loaded snapshots: "Not above 35.00% since 15:20 (above from
 *   11:20).", "Went from above to not above between 14:20 and 15:20." and the last check;
 * - before a first check: "Not checked yet."
 */
export function alertStatusLines(alert: Alert, reference: string, priceDigits: number | null = null): string[] {
  const state = alert.state;
  if (state === null) return [NOT_CHECKED_YET];
  const time = (at: string) => formatAlertTime(at, reference);
  const other: AlertSide = state.side === 'past' ? 'notPast' : 'past';
  const lines: string[] = [];
  if (state.previousSideSince !== undefined && state.previousSideUntil !== undefined) {
    lines.push(
      `${sideText(alert, state.side, priceDigits)} since ${time(state.sinceAt)} (${sideWord(alert, other)} from ${time(state.previousSideSince)}).`,
    );
    lines.push(
      `Went from ${sideWord(alert, other)} to ${sideWord(alert, state.side)} between ` +
        `${time(state.previousSideUntil)} and ${time(state.sinceAt)}.`,
    );
  } else {
    lines.push(`${sideText(alert, state.side, priceDigits)} since ${time(state.sinceAt)}.`);
  }
  lines.push(`Last checked ${time(state.lastCheckedAt)} at ${valueText(alert, state.lastValue, priceDigits)}.`);
  return lines;
}

/** One row of the board's Alerts section: an alert past its threshold. */
export type TriggeredAlertRow = {
  market: string;
  /** The contract's symbol, or `null` for the market's spot alert. */
  symbol: string | null;
  /** e.g. "USDTRYZ2026 · above 35.00% · 35.44% at 14:20", or "USD/TRY spot · above 51.0000 · 51.2345 at 14:20". */
  text: string;
  /** e.g. "USDTRYZ2026, above 35.00%, 35.44% at 14:20", or "USD/TRY spot, above 51.0000, 51.2345 at 14:20". */
  accessibilityLabel: string;
};

/**
 * The board's Alerts section: every alert past its threshold in every market the snapshot lists (not
 * only the selected one), for contracts and markets the file still lists, ordered by the file's market
 * order, then within a market the spot alert before its contracts, in the file's contract order.
 * Empty when none is past, which hides the section.
 */
export function triggeredAlertRowsOf(snapshot: MarketSnapshot, alerts: readonly Alert[]): TriggeredAlertRow[] {
  const rows: Array<TriggeredAlertRow & { order: [number, number] }> = [];
  for (const alert of alerts) {
    if (alert.state?.side !== 'past') continue;
    const marketIndex = snapshot.marketOrder.indexOf(alert.market);
    const market = marketOf(snapshot, alert.market);
    if (marketIndex < 0 || market === null) continue;
    let name: string;
    let order: number;
    if (alert.kind === SPOT_PRICE_ALERT) {
      name = spotName(market.pair);
      order = -1;
    } else {
      order = market.contracts.findIndex((contract) => contract.symbol === alert.symbol);
      if (order < 0) continue;
      name = alert.symbol;
    }
    const condition = conditionText(alert, market.priceDigits);
    const seen = `${valueText(alert, alert.state.lastValue, market.priceDigits)} at ${formatAlertTime(alert.state.lastCheckedAt, snapshot.generatedAt)}`;
    rows.push({
      market: alert.market,
      symbol: alert.kind === SPOT_PRICE_ALERT ? null : alert.symbol,
      text: `${name} · ${condition} · ${seen}`,
      accessibilityLabel: `${name}, ${condition}, ${seen}`,
      order: [marketIndex, order],
    });
  }
  rows.sort((a, b) => a.order[0] - b.order[0] || a.order[1] - b.order[1]);
  return rows.map(({ order: _order, ...row }) => row);
}

// ---------------------------------------------------------------------------------------------
// Spot alerts: the board's button and the spot screen
// ---------------------------------------------------------------------------------------------

/** A market's spot as named in the board's rows and the spot screen's title, e.g. "USD/TRY spot". */
export function spotName(pair: string): string {
  return `${pair} spot`;
}

/** The board's spot alert button. */
export type SpotAlertButton = {
  /** Whether the market has a spot alert. */
  set: boolean;
  /** "Spot alert", or "Alert: above 51.0000" when one is set. */
  text: string;
  /** "Spot alert for USD/TRY", or "Spot alert for USD/TRY, above 51.0000" when one is set. */
  accessibilityLabel: string;
};

/** The board's spot alert button for `market`, whose spot alert is `alert` (or `null`). */
export function spotAlertButtonOf(market: Pick<Market, 'pair' | 'priceDigits'>, alert: SpotAlert | null): SpotAlertButton {
  if (alert === null) return { set: false, text: 'Spot alert', accessibilityLabel: `Spot alert for ${market.pair}` };
  const condition = conditionText(alert, market.priceDigits);
  return { set: true, text: `Alert: ${condition}`, accessibilityLabel: `Spot alert for ${market.pair}, ${condition}` };
}
