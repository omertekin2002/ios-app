/**
 * Text for the futures board: the sentences screen readers speak for each row and the header.
 *
 * Pure module: no React Native imports, so `node --test` can run it directly.
 * Values are read as published, never recalculated.
 */

import type { Contract, Market } from '../data/market/schema.ts';
import { formatDays, formatPercent, formatPrice, formatSignedPercent, formatTimestamp } from './format.ts';
import type { LastUpdateCue } from './last-update.ts';

/** A contract's `status` that means it has a price. */
export const AVAILABLE_STATUS = 'available';

export function isAvailable(contract: Contract): boolean {
  return contract.status === AVAILABLE_STATUS;
}

function orNotAvailable(text: string, value: number | null): string {
  return value === null ? 'not available' : text;
}

/**
 * One sentence with every value a board row shows, e.g.
 * "Dec 2026 contract: last price 52.1200, price change -0.07%, annual yield 35.44%, 30 days to maturity."
 * The change is the contract's published `change_percent`, never computed from its prices.
 * With `earlierYield` (the row's "was" yield, from `lib/seen-yields.ts`), it follows the annual
 * yield: "annual yield 35.44%, was 35.12%, 30 days to maturity."
 * With `lastUpdate` (the row's cue, from `lib/last-update.ts`), its spoken form ends the label:
 * "… 30 days to maturity. Last update Friday 18:09."
 */
export function contractAccessibilityLabel(
  contract: Contract,
  priceDigits: number,
  earlierYield: number | null = null,
  lastUpdate: LastUpdateCue | null = null,
): string {
  const last = orNotAvailable(formatPrice(contract.last, priceDigits), contract.last);
  const change = orNotAvailable(formatSignedPercent(contract.changePercent), contract.changePercent);
  const yieldText = orNotAvailable(
    formatPercent(contract.annualizedYieldPercent),
    contract.annualizedYieldPercent,
  );
  const was =
    earlierYield !== null && Number.isFinite(earlierYield) && contract.annualizedYieldPercent !== null
      ? `, was ${formatPercent(earlierYield)}`
      : '';
  const sentence =
    `${contract.label} contract: last price ${last}, price change ${change}, annual yield ${yieldText}${was}, ` +
    `${formatDays(contract.daysToMaturity)} to maturity.`;
  const withStatus = isAvailable(contract) ? sentence : `${sentence} Status: ${contract.status}.`;
  return lastUpdate === null ? withStatus : `${withStatus} ${lastUpdate.spoken}.`;
}

/** e.g. "USD/TRY spot 50.8367, change +0.10%." */
export function spotAccessibilityLabel(market: Market): string {
  const change = orNotAvailable(formatSignedPercent(market.spot.changePercent), market.spot.changePercent);
  return `${market.pair} spot ${formatPrice(market.spot.last, market.priceDigits)}, change ${change}.`;
}

/**
 * When the spot price was published, as the spot screen says it, e.g. "Updated 2026-12-01 18:00
 * (UTC+03:00)." in its published offset, or "Update time not published." when the file has none.
 */
export function spotUpdatedText(market: Pick<Market, 'spot'>): string {
  const at = market.spot.updatedAt;
  return at === null ? 'Update time not published.' : `Updated ${formatTimestamp(at)}.`;
}
