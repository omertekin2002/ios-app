/**
 * Which board rows show a contract's earlier published annual yield ("was 35.12% / yr"): those
 * whose yield, as the row writes it now, reads differently from the one in the visit's baseline
 * (the market's yields as the board last showed them, `data/market/seen-yields.ts`).
 *
 * Only published values are shown. Nothing here subtracts one value from another: two values are
 * compared by the text the row would write for them, so float noise that formats the same marks
 * nothing.
 *
 * Pure module: no React Native imports, so `node --test` can run it directly.
 */

import type { SeenMarket } from '../data/market/seen-yields.ts';
import type { Contract } from '../data/market/schema.ts';
import { formatPercent } from './format.ts';

/** How a yield is written on the row (the device's separators by default). */
export type PercentFormatter = (value: number) => string;

const defaultFormat: PercentFormatter = (value) => formatPercent(value);

/**
 * The earlier published yield to show on `contract`'s row, or `null`: shown only when the baseline
 * has a yield for the contract, the contract publishes one now, and the two read differently once
 * formatted. A contract the baseline doesn't list (newly listed), or no baseline at all, shows none.
 */
export function earlierYieldOf(
  baseline: SeenMarket | null | undefined,
  contract: Pick<Contract, 'symbol' | 'annualizedYieldPercent'>,
  format: PercentFormatter = defaultFormat,
): number | null {
  if (baseline === null || baseline === undefined) return null;
  const current = contract.annualizedYieldPercent;
  if (typeof current !== 'number' || !Number.isFinite(current)) return null;
  if (!Object.prototype.hasOwnProperty.call(baseline.yields, contract.symbol)) return null;
  const earlier = baseline.yields[contract.symbol];
  if (typeof earlier !== 'number' || !Number.isFinite(earlier)) return null;
  return format(earlier) === format(current) ? null : earlier;
}

/**
 * The earlier yield of each of `contracts` that shows one (see {@link earlierYieldOf}), by symbol.
 * Contracts that show none are absent.
 */
export function earlierYieldsOf(
  baseline: SeenMarket | null | undefined,
  contracts: readonly Pick<Contract, 'symbol' | 'annualizedYieldPercent'>[],
  format: PercentFormatter = defaultFormat,
): ReadonlyMap<string, number> {
  const earlier = new Map<string, number>();
  if (baseline === null || baseline === undefined) return earlier;
  for (const contract of contracts) {
    const value = earlierYieldOf(baseline, contract, format);
    if (value !== null) earlier.set(contract.symbol, value);
  }
  return earlier;
}

/** The row's line for an earlier yield, e.g. "was 35.12% / yr". */
export function earlierYieldText(earlier: number, format: PercentFormatter = defaultFormat): string {
  return `was ${format(earlier)} / yr`;
}
