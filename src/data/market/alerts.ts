/**
 * The alerts the user set, remembered on the device, each with the state Vade last saw it in (which
 * side of its threshold the published value was on, since when, and what it last read). Two kinds:
 * - `contract-yield`: a futures contract's published annual yield, at most one per market + symbol;
 * - `spot-price`: a market's published spot `last`, at most one per market.
 *
 * A contract alert names a market key and the contract's published `symbol` (e.g. `USDTRY` +
 * `USDTRYZ2026`), as a pin does, so it still points at the same contract after the file changes, and a
 * contract that drops out of `market.json` keeps its alert. A spot alert names only the market key,
 * and a market that drops out of the file keeps its alert too. Both kinds share one entry.
 *
 * Storage is injected (AsyncStorage in the app, a Map in tests). Reading never throws: a value that is
 * missing, corrupt, unreadable or of the wrong shape counts as no alerts (an alert whose saved state
 * alone is unreadable keeps the alert and reads as not checked yet). Writing never throws either: a
 * refused write returns `false`, and the app keeps the alerts for the rest of the session.
 * Whether an alert is past its threshold is decided by `lib/alerts.ts`, not here.
 *
 * Pure module: no React Native imports, so `node --test` can run it directly.
 */

import type { KeyValueStorage } from './cache.ts';

/** Versioned, so a later change to the entry's shape can use a new key instead of misreading. */
export const ALERTS_KEY = 'vade.alerts.v1';

/** A contract's published annual yield against a threshold. */
export const CONTRACT_YIELD_ALERT = 'contract-yield';

/** A market's published spot price (`spot.last`) against a threshold. */
export const SPOT_PRICE_ALERT = 'spot-price';

/** "Above 35" means greater than 35; "below 35" means less than 35. */
export const ALERT_DIRECTIONS = ['above', 'below'] as const;
export type AlertDirection = (typeof ALERT_DIRECTIONS)[number];

/** Which side of its threshold the published value was on: past it, or not (including exactly at it). */
export type AlertSide = 'past' | 'notPast';

/**
 * What Vade last saw for an alert. Times are the contract's (or the spot's) published `updated_at`, or
 * the snapshot's `generated_at` when that is null, kept as published (ISO 8601 with offset). Nothing
 * is recalculated or interpolated.
 */
export type AlertState = {
  side: AlertSide;
  /** The first time the value was seen on this side. */
  sinceAt: string;
  /** When the side changed between two loaded snapshots: the last time seen on the old side. */
  previousSideUntil?: string;
  /** When the side changed: the first time seen on the old side. */
  previousSideSince?: string;
  /** The time of the last value read. */
  lastCheckedAt: string;
  /** The last published value read: an annual yield in percent, or a spot price in the market's units. */
  lastValue: number;
  /** The `generated_at` of the snapshot that last changed this state; an older or equal one is ignored. */
  snapshotAt: string;
};

/** One alert on a contract's published annual yield. */
export type ContractAlert = {
  kind: typeof CONTRACT_YIELD_ALERT;
  /** A market key from `market.json`, e.g. `USDTRY`. */
  market: string;
  /** The contract's published symbol, e.g. `USDTRYZ2026`. */
  symbol: string;
  direction: AlertDirection;
  /** The threshold, in percent (35.5 means 35.5%). */
  threshold: number;
  /** `null` until a snapshot listing the contract with a published yield has been checked. */
  state: AlertState | null;
};

/** One alert on a market's published spot price. */
export type SpotAlert = {
  kind: typeof SPOT_PRICE_ALERT;
  /** A market key from `market.json`, e.g. `USDTRY`. */
  market: string;
  direction: AlertDirection;
  /** The threshold, a price in the market's units (51.5 means a USD/TRY spot of 51.5). */
  threshold: number;
  /** `null` until a snapshot listing the market has been checked. */
  state: AlertState | null;
};

/** Any saved alert. */
export type Alert = ContractAlert | SpotAlert;

/** What is stored under {@link ALERTS_KEY}, as JSON. */
type AlertsEntry = {
  /** Oldest alert first. */
  alerts: Alert[];
};

/** Whether `alert` is the contract alert on `market` + `symbol`. */
export function isAlertOn(alert: Alert, market: string, symbol: string): alert is ContractAlert {
  return alert.kind === CONTRACT_YIELD_ALERT && alert.market === market && alert.symbol === symbol;
}

/** Whether `alert` is the spot alert on `market`. */
export function isSpotAlertOn(alert: Alert, market: string): alert is SpotAlert {
  return alert.kind === SPOT_PRICE_ALERT && alert.market === market;
}

/** What makes an alert unique: its kind and what it is set on. */
function targetOf(alert: Alert): string {
  return alert.kind === SPOT_PRICE_ALERT ? `spot\u0000${alert.market}` : `contract\u0000${alert.market}\u0000${alert.symbol}`;
}

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isTime(value: unknown): value is string {
  return typeof value === 'string' && value !== '' && !Number.isNaN(Date.parse(value));
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isDirection(value: unknown): value is AlertDirection {
  return typeof value === 'string' && (ALERT_DIRECTIONS as readonly string[]).includes(value);
}

/** A saved state, or `null` when it is missing or unreadable (the alert then reads as not checked yet). */
function readState(value: unknown): AlertState | null {
  if (!isObject(value)) return null;
  const { side, sinceAt, previousSideUntil, previousSideSince, lastCheckedAt, lastValue, snapshotAt } = value;
  if (side !== 'past' && side !== 'notPast') return null;
  if (!isTime(sinceAt) || !isTime(lastCheckedAt) || !isTime(snapshotAt) || !isFiniteNumber(lastValue)) return null;
  const state: AlertState = { side, sinceAt, lastCheckedAt, lastValue, snapshotAt };
  // The two ends of a side change go together; one without the other is dropped.
  if (isTime(previousSideUntil) && isTime(previousSideSince)) {
    state.previousSideUntil = previousSideUntil;
    state.previousSideSince = previousSideSince;
  }
  return state;
}

/** A saved alert of either kind, or `null` when its shape is wrong. */
function readAlert(value: unknown): Alert | null {
  if (!isObject(value)) return null;
  const { kind, market, symbol, direction, threshold } = value;
  if (typeof market !== 'string' || market === '') return null;
  if (!isDirection(direction) || !isFiniteNumber(threshold)) return null;
  if (kind === SPOT_PRICE_ALERT) return { kind, market, direction, threshold, state: readState(value.state) };
  if (kind !== CONTRACT_YIELD_ALERT) return null;
  if (typeof symbol !== 'string' || symbol === '') return null;
  return { kind, market, symbol, direction, threshold, state: readState(value.state) };
}

/** `alerts` with only the first alert per contract and per market spot kept, order kept. */
function uniqueAlerts(alerts: readonly Alert[]): Alert[] {
  const seen = new Set<string>();
  const unique: Alert[] = [];
  for (const alert of alerts) {
    const target = targetOf(alert);
    if (seen.has(target)) continue;
    seen.add(target);
    unique.push(alert);
  }
  return unique;
}

/**
 * Reads a stored entry's text (what {@link ALERTS_KEY} holds) synchronously, e.g. for a store that
 * hydrates before the first render. Returns none when it is missing or unusable. Never throws.
 */
export function parseAlertsEntry(text: string | null): Alert[] {
  if (text === null) return [];
  try {
    const entry: unknown = JSON.parse(text);
    if (!isObject(entry) || !Array.isArray(entry.alerts)) return [];
    const alerts = entry.alerts.map(readAlert);
    if (alerts.some((alert) => alert === null)) return [];
    return uniqueAlerts(alerts as Alert[]);
  } catch {
    return [];
  }
}

/** The saved alerts of both kinds, oldest first, or none when there is no usable entry. Never throws. */
export async function readAlerts(storage: KeyValueStorage): Promise<Alert[]> {
  try {
    return parseAlertsEntry(await storage.getItem(ALERTS_KEY));
  } catch {
    return [];
  }
}

/**
 * Remembers the alerts (a repeated contract or market spot dropped, order kept). Returns whether they
 * were saved; storage failures are reported as `false`, never thrown.
 */
export async function saveAlerts(storage: KeyValueStorage, alerts: readonly Alert[]): Promise<boolean> {
  const entry: AlertsEntry = { alerts: uniqueAlerts(alerts) };
  try {
    await storage.setItem(ALERTS_KEY, JSON.stringify(entry));
    return true;
  } catch {
    return false;
  }
}

/** What the contract screen's Save sets: the contract, its direction and threshold. */
export type AlertSetting = Pick<ContractAlert, 'market' | 'symbol' | 'direction' | 'threshold'>;

/**
 * `alerts` with `setting` saved on its contract: an existing alert there is replaced in place (keeping
 * its state when neither its direction nor its threshold changed, otherwise starting as not checked
 * yet), or a new one is added last. An empty market or symbol, or a threshold that is not a finite
 * number, changes nothing. Returns a new array.
 */
export function setContractAlert(alerts: readonly Alert[], setting: AlertSetting): Alert[] {
  const { market, symbol, direction, threshold } = setting;
  if (market === '' || symbol === '' || !isFiniteNumber(threshold) || !isDirection(direction)) return [...alerts];
  const existing = alerts.find((alert): alert is ContractAlert => isAlertOn(alert, market, symbol));
  const unchanged = existing !== undefined && existing.direction === direction && existing.threshold === threshold;
  const next: ContractAlert = {
    kind: CONTRACT_YIELD_ALERT,
    market,
    symbol,
    direction,
    threshold,
    state: unchanged ? existing.state : null,
  };
  return existing === undefined
    ? [...alerts, next]
    : alerts.map((alert) => (alert === existing ? next : alert));
}

/** `alerts` without the alert on `market` + `symbol`, if there was one. Returns a new array. */
export function removeContractAlert(alerts: readonly Alert[], market: string, symbol: string): Alert[] {
  return alerts.filter((alert) => !isAlertOn(alert, market, symbol));
}

/** What the spot screen's Save sets: the market, its direction and threshold. */
export type SpotAlertSetting = Pick<SpotAlert, 'market' | 'direction' | 'threshold'>;

/**
 * `alerts` with `setting` saved on its market's spot, by the same rules as {@link setContractAlert}:
 * an existing spot alert there is replaced in place (keeping its state when neither its direction nor
 * its threshold changed, otherwise starting as not checked yet), or a new one is added last. An empty
 * market or a threshold that is not a finite number changes nothing. Returns a new array.
 */
export function setSpotAlert(alerts: readonly Alert[], setting: SpotAlertSetting): Alert[] {
  const { market, direction, threshold } = setting;
  if (market === '' || !isFiniteNumber(threshold) || !isDirection(direction)) return [...alerts];
  const existing = alerts.find((alert): alert is SpotAlert => isSpotAlertOn(alert, market));
  const unchanged = existing !== undefined && existing.direction === direction && existing.threshold === threshold;
  const next: SpotAlert = {
    kind: SPOT_PRICE_ALERT,
    market,
    direction,
    threshold,
    state: unchanged ? existing.state : null,
  };
  return existing === undefined
    ? [...alerts, next]
    : alerts.map((alert) => (alert === existing ? next : alert));
}

/** `alerts` without the spot alert on `market`, if there was one. Returns a new array. */
export function removeSpotAlert(alerts: readonly Alert[], market: string): Alert[] {
  return alerts.filter((alert) => !isSpotAlertOn(alert, market));
}
