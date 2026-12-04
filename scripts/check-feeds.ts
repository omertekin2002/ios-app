/**
 * `npm run check:feeds`: downloads the live `market.json` and `funds.json` with the app's own
 * fetches, checks that each still fits the app's readers (`src/lib/feed-contract.ts`), prints a short
 * report per feed and exits 1 on any problem, including a download error (which the report names).
 *
 * `FEEDS_MARKET_URL` and `FEEDS_FUNDS_URL` override the URLs, e.g. to try a broken copy.
 * Run by `.github/workflows/feeds.yml` every weekday.
 */

import { checkFeeds, formatReports } from '../src/lib/feed-contract.ts';

const reports = await checkFeeds({
  fetch: globalThis.fetch,
  marketUrl: process.env.FEEDS_MARKET_URL || undefined,
  fundsUrl: process.env.FEEDS_FUNDS_URL || undefined,
});
console.log(formatReports(reports));
process.exitCode = reports.some((report) => report.problems.length > 0) ? 1 : 0;
