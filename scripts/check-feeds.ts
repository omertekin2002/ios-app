/**
 * `npm run check:feeds`: downloads the live `market.json`, `funds.json` and each required market's
 * history archive (`history/USDTRY.json`, `history/EURTRY.json`, `history/XAUTRY.json`) with the
 * app's own fetches, checks that each still fits the app's readers (`src/lib/feed-contract.ts`),
 * prints a short report per feed and exits 1 on any problem, including a download error (which the
 * report names) or an archive larger than the size ceiling.
 *
 * `FEEDS_MARKET_URL`, `FEEDS_FUNDS_URL` and `FEEDS_HISTORY_BASE_URL` (the folder holding
 * `<MARKET>.json`) override the URLs, e.g. to try a broken copy.
 * Run by `.github/workflows/feeds.yml` every weekday.
 */

import { checkFeeds, formatReports } from '../src/lib/feed-contract.ts';

const reports = await checkFeeds({
  fetch: globalThis.fetch,
  marketUrl: process.env.FEEDS_MARKET_URL || undefined,
  fundsUrl: process.env.FEEDS_FUNDS_URL || undefined,
  historyBaseUrl: process.env.FEEDS_HISTORY_BASE_URL || undefined,
});
console.log(formatReports(reports));
process.exitCode = reports.some((report) => report.problems.length > 0) ? 1 : 0;
