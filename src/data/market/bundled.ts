/**
 * The bundled sample snapshot: a copy of futuresyield's public `data/market.json`, read through
 * the same reader live data will use. It is sample data, not live prices.
 */

import fixture from './fixtures/market.v4.json';
import { parseMarketSnapshot, type MarketSnapshot } from './schema.ts';

export const bundledSnapshot: MarketSnapshot = parseMarketSnapshot(fixture);
