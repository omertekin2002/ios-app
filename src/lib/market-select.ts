/**
 * Which market the board shows, and the switcher's segments.
 *
 * The board shows the market the user last chose when the current file still has it, and the
 * file's `default_market` otherwise (first launch, a market futuresyield dropped, a bad preference).
 *
 * Pure module: no React Native imports, so `node --test` can run it directly.
 */

import { defaultMarketOf, type Market, type MarketSnapshot } from '../data/market/schema.ts';

/** One segment of the market switcher. */
export type MarketTab = {
  key: string;
  /** The label and the name screen readers speak, e.g. `EUR/TRY`. */
  pair: string;
  selected: boolean;
};

function hasMarket(snapshot: MarketSnapshot, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(snapshot.markets, key);
}

/** The key of the market to show: `preferredKey` if this file has it, else `default_market`. */
export function selectedMarketKeyOf(snapshot: MarketSnapshot, preferredKey: string | null): string {
  return preferredKey !== null && hasMarket(snapshot, preferredKey) ? preferredKey : snapshot.defaultMarket;
}

/** The market to show: the preferred one if this file has it, else `default_market`. */
export function selectedMarketOf(snapshot: MarketSnapshot, preferredKey: string | null): Market {
  const key = selectedMarketKeyOf(snapshot, preferredKey);
  return key === snapshot.defaultMarket ? defaultMarketOf(snapshot) : (snapshot.markets[key] as Market);
}

/** One segment per market, in the file's `market_order`, with exactly one selected. */
export function marketTabsOf(snapshot: MarketSnapshot, preferredKey: string | null): MarketTab[] {
  const selectedKey = selectedMarketKeyOf(snapshot, preferredKey);
  return snapshot.marketOrder.map((key) => ({
    key,
    pair: (snapshot.markets[key] as Market).pair,
    selected: key === selectedKey,
  }));
}
