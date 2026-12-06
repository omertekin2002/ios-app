/**
 * Annual-yield alerts on futures contracts: reading the threshold the user types, checking each
 * loaded snapshot against the saved alerts, and the text the contract screen's Alert section and the
 * board's Alerts section show and speak.
 *
 * Pure module: no React Native imports, so `node --test` can run it directly. The published annual
 * yield is compared as is with the threshold, strictly ("above 35" means greater than 35, "below"
 * less than 35; exactly 35 has passed neither). Nothing is recalculated or interpolated: Vade only
 * knows what each snapshot it loads says.
 */

import {
  CONTRACT_YIELD_ALERT,
  type AlertDirection,
  type AlertSide,
  type AlertState,
  type ContractAlert,
} from '../data/market/alerts.ts';
import type { Contract, MarketSnapshot } from '../data/market/schema.ts';
import { formatPercent } from './format.ts';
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

/** e.g. "35.5" with `.` decimals, "35,5" with `,`. */
function example(separators: NumberSeparators): string {
  return `35${separators.decimal}5`;
}

/**
 * Reads a threshold in percent as the user typed it, with the device's separators: `35,5` with a
 * Turkish region and `35.5` with en-US both give 35.5. A leading minus, grouping in the right places
 * (`1.000,5`) and a trailing `%` are accepted. Empty, non-numeric or ambiguous input (a grouping
 * separator in the wrong place, such as `35.5` with a Turkish region, or two decimal separators) is
 * rejected with the reason to show.
 */
export function parseThreshold(text: string, separators: NumberSeparators = numberSeparators()): ThresholdParse {
  const trimmed = text.trim().replace(/\s*%$/, '').trim();
  if (trimmed === '') return { ok: false, reason: `Enter an annual yield in percent, e.g. ${example(separators)}.` };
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
 * A published yield next to `threshold`: as the board writes yields ("35.44%"), or with as many digits
 * as the threshold has when it has more, and more still when it would otherwise read the same as the
 * threshold without being equal to it, so the result is explained, e.g. "35.435%" against "35.44%".
 */
export function formatAlertValue(
  value: number,
  threshold: number,
  separators: NumberSeparators = numberSeparators(),
): string {
  let digits = thresholdDigits(threshold);
  while (
    value !== threshold &&
    digits < MAX_VALUE_DECIMALS &&
    formatPercent(value, digits, separators) === formatPercent(threshold, digits, separators)
  ) {
    digits += 1;
  }
  return formatPercent(value, digits, separators);
}

// ---------------------------------------------------------------------------------------------
// Checking snapshots
// ---------------------------------------------------------------------------------------------

/** Whether `value` is past `threshold` in `direction`, strictly: exactly at it is not past. */
export function isPast(direction: AlertDirection, threshold: number, value: number): boolean {
  return direction === 'above' ? value > threshold : value < threshold;
}

/** The contract `market` + `symbol` in `snapshot`, or `null` when the file doesn't list it. */
function contractOf(snapshot: MarketSnapshot, market: string, symbol: string): Contract | null {
  const found = snapshot.markets[market];
  if (found === undefined) return null;
  return found.contracts.find((contract) => contract.symbol === symbol) ?? null;
}

/**
 * `alert` checked against `snapshot`. The same object comes back when nothing changes: a contract the
 * snapshot doesn't list, a `null` yield, a snapshot not newer than the last one that changed the
 * state (by `generated_at`), or the same value at the same time on the same side.
 */
export function evaluateAlert(alert: ContractAlert, snapshot: MarketSnapshot): ContractAlert {
  if (alert.kind !== CONTRACT_YIELD_ALERT) return alert;
  const contract = contractOf(snapshot, alert.market, alert.symbol);
  const value = contract?.annualizedYieldPercent ?? null;
  if (contract === null || value === null) return alert;
  const previous = alert.state;
  const generatedAt = Date.parse(snapshot.generatedAt);
  if (previous !== null && !(generatedAt > Date.parse(previous.snapshotAt))) return alert;

  const at = contract.updatedAt ?? snapshot.generatedAt;
  const side: AlertSide = isPast(alert.direction, alert.threshold, value) ? 'past' : 'notPast';
  let state: AlertState;
  if (previous === null) {
    state = { side, sinceAt: at, lastCheckedAt: at, lastValue: value, snapshotAt: snapshot.generatedAt };
  } else if (previous.side === side) {
    if (previous.lastCheckedAt === at && previous.lastValue === value) return alert;
    state = { ...previous, lastCheckedAt: at, lastValue: value, snapshotAt: snapshot.generatedAt };
  } else {
    state = {
      side,
      sinceAt: at,
      previousSideSince: previous.sinceAt,
      previousSideUntil: previous.lastCheckedAt,
      lastCheckedAt: at,
      lastValue: value,
      snapshotAt: snapshot.generatedAt,
    };
  }
  return { ...alert, state };
}

/**
 * Every alert checked against `snapshot` (each market's alerts against the same file). The same
 * array comes back when nothing changed, so the caller saves only on a change.
 */
export function evaluateAlerts(alerts: readonly ContractAlert[], snapshot: MarketSnapshot): readonly ContractAlert[] {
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

/** e.g. "above 35.00%". */
export function conditionText(alert: Pick<ContractAlert, 'direction' | 'threshold'>): string {
  return `${alert.direction} ${formatThreshold(alert.threshold)}`;
}

function capitalized(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** e.g. "Above 35.00%" when past, "Not above 35.00%" when not. */
function sideText(alert: ContractAlert, side: AlertSide): string {
  const condition = conditionText(alert);
  return side === 'past' ? capitalized(condition) : `Not ${condition}`;
}

/** e.g. "above" when past, "not above" when not. */
function sideWord(alert: ContractAlert, side: AlertSide): string {
  return side === 'past' ? alert.direction : `not ${alert.direction}`;
}

/**
 * The contract screen's status lines for `alert`, its times written against `reference` (the current
 * snapshot's `generated_at`), e.g.
 * - "Above 35.00% since 11:20." and "Last checked 14:20 at 35.44%.";
 * - after the yield moved back between two loaded snapshots: "Not above 35.00% since 15:20 (above from
 *   11:20).", "Went from above to not above between 14:20 and 15:20." and the last check;
 * - before a first check: "Not checked yet."
 */
export function alertStatusLines(alert: ContractAlert, reference: string): string[] {
  const state = alert.state;
  if (state === null) return [NOT_CHECKED_YET];
  const time = (at: string) => formatAlertTime(at, reference);
  const other: AlertSide = state.side === 'past' ? 'notPast' : 'past';
  const lines: string[] = [];
  if (state.previousSideSince !== undefined && state.previousSideUntil !== undefined) {
    lines.push(
      `${sideText(alert, state.side)} since ${time(state.sinceAt)} (${sideWord(alert, other)} from ${time(state.previousSideSince)}).`,
    );
    lines.push(
      `Went from ${sideWord(alert, other)} to ${sideWord(alert, state.side)} between ` +
        `${time(state.previousSideUntil)} and ${time(state.sinceAt)}.`,
    );
  } else {
    lines.push(`${sideText(alert, state.side)} since ${time(state.sinceAt)}.`);
  }
  lines.push(`Last checked ${time(state.lastCheckedAt)} at ${formatAlertValue(state.lastValue, alert.threshold)}.`);
  return lines;
}

/** One row of the board's Alerts section: an alert past its threshold. */
export type TriggeredAlertRow = {
  market: string;
  symbol: string;
  /** e.g. "USDTRYZ2026 · above 35.00% · 35.44% at 14:20". */
  text: string;
  /** e.g. "USDTRYZ2026, above 35.00%, 35.44% at 14:20". */
  accessibilityLabel: string;
};

/**
 * The board's Alerts section: every alert past its threshold in every market the snapshot lists (not
 * only the selected one), for contracts the file still lists, ordered by the file's market order,
 * then its contract order. Empty when none is past, which hides the section.
 */
export function triggeredAlertRowsOf(snapshot: MarketSnapshot, alerts: readonly ContractAlert[]): TriggeredAlertRow[] {
  const rows: Array<TriggeredAlertRow & { order: [number, number] }> = [];
  for (const alert of alerts) {
    if (alert.state?.side !== 'past') continue;
    const marketIndex = snapshot.marketOrder.indexOf(alert.market);
    const market = snapshot.markets[alert.market];
    if (marketIndex < 0 || market === undefined) continue;
    const contractIndex = market.contracts.findIndex((contract) => contract.symbol === alert.symbol);
    if (contractIndex < 0) continue;
    const condition = conditionText(alert);
    const seen = `${formatAlertValue(alert.state.lastValue, alert.threshold)} at ${formatAlertTime(alert.state.lastCheckedAt, snapshot.generatedAt)}`;
    rows.push({
      market: alert.market,
      symbol: alert.symbol,
      text: `${alert.symbol} · ${condition} · ${seen}`,
      accessibilityLabel: `${alert.symbol}, ${condition}, ${seen}`,
      order: [marketIndex, contractIndex],
    });
  }
  rows.sort((a, b) => a.order[0] - b.order[0] || a.order[1] - b.order[1]);
  return rows.map(({ order: _order, ...row }) => row);
}
