# Vade

Vade is a fast, offline-first iPhone app for public market data: first the TRY futures curve that
[futuresyield](https://github.com/omertekin2002/futuresyield) publishes (USD/TRY, EUR/TRY and XAU/TRY
spot and futures, with premiums and implied yields) and the TEFAS fund list from
[fund-returns](https://github.com/omertekin2002/fund-returns).
It reads only public GitHub Pages JSON, has no backend, accounts or keys, and shows published values
as they are. It is built with React Native, Expo (SDK 58) and Expo Router, from Linux, without a Mac.
It has two tabs. **Futures** shows the futures board from futuresyield's live `market.json`: a switcher at the top
chooses USD/TRY, EUR/TRY or XAU/TRY, and the app reopens on the market you chose last (USD/TRY, the
file's default, on first launch or when the file no longer has it). It opens on the last copy it
saved, refreshes in the background (and on pull to refresh or return to the foreground), works offline,
and a banner says how old the data is: fresh, delayed (older than two refresh intervals while
futuresyield should be publishing, weekdays 09:20–23:20 Istanbul time) or market closed.
Each contract row shows its last price with the contract's published daily change next to it, written
and coloured as the spot header's change (green up, red down, "—" when the file publishes none, never
computed from the prices); VoiceOver reads it as "price change" between the last price and the annual
yield. When a row's annual yield reads differently from the one the board showed before this visit (a
visit starts at launch and on each return to the foreground), the row also shows the earlier published
yield under it, "was 35.12% / yr", in the list and in Pinned, and VoiceOver adds ", was 35.12%" after
the annual yield. Only published values are shown, never a difference. The yields each market showed are
saved on the device (`vade.board.seen.v1`) as the board shows them; the first time a market shows in a
visit, the saved ones become that visit's baseline, so a newer file later in the same visit is compared
against the same baseline and a relaunch with the same file marks nothing.
A row whose contract's published `updated_at` falls on an earlier Istanbul calendar day than the file's
`market_date` says when it last traded, under its days to maturity: `Last update Fri 18:09` when that
day is 1 to 6 days back, or `Last update 4 Dec 18:09` 7 or more days back, with the published time in
Istanbul (UTC+3, whatever the device's time zone or the timestamp's offset; never a duration). It shows
in the list and in Pinned, and VoiceOver ends the row's label with it ("Last update Friday 18:09.").
A row shows none when `updated_at` is missing or unreadable, when `market_date` is empty or isn't a
`YYYY-MM-DD` day, or when the update is on or after `market_date`; and a market where no contract has
an update on `market_date` yet (before the open) marks no row at all.
Under the spot price, a chart draws the chosen market's implied annual yield curve: one point per
available contract with a published annual yield, by days to maturity, labelled with the lowest and
highest yield and the first and last maturity. Tapping the curve selects the nearest contract (a touch
left or right of the plot picks the first or last one), and dragging sideways scrubs along it; a guide
line and a larger dot mark the selection, and a line above the chart reads its symbol, annual yield and
days to maturity as published, e.g. `USDTRYZ2026 · 35.44% · 30 days` (before a selection it says "Tap
the curve to read a contract"). Tapping that line opens the contract; tapping the selected point again
clears it. Switching market clears the selection, and a refresh keeps it while the contract is still on
the curve. A mostly vertical drag that starts on the chart still scrolls the board and pulls to refresh,
and leaves the selection as it was. VoiceOver reads the chart as one adjustable element: its spoken
summary as the label and the selected contract's read-out as the value (e.g. "USD/TRY USDTRYZ2026:
annual yield 35.44%, 30 days to maturity"), with the hint "Swipe up or down to read each contract".
Swiping up steps to the next contract and down to the previous one (from the first or last one with
nothing selected, staying on the end one past either end), through the same selection as touch, so the
guide line, dot and read-out line follow along. The chart's title is a heading for VoiceOver's rotor. A
chart with fewer than two points stays a single static image.
A Yield/Price control above the chart switches it to the futures price curve: one point per available
contract with a published last price, by days to maturity, labelled with the lowest and highest price
(in the market's `price_digits`) and the first and last maturity, and a dashed line at the published
spot, labelled e.g. `Spot 50.8367` (the y range always includes it). It reads by touch the same way,
e.g. `USDTRYZ2026 · 52.1200 · 30 days`, and tapping that line opens the contract; VoiceOver steps
through it by swiping up or down in the same way. Switching between
Yield and Price clears the selection. The choice is saved on the device (`vade.board.curve.v1`) and
survives a relaunch; a missing or corrupt value opens on Yield.
Tapping a contract opens its detail screen. First, under a "History" heading, a Yield/Price switch and a
chart. Yield (the default) shows the contract's published annual yield at each archived close, from
futuresyield's end-of-day history archive
(`https://omertekin2002.github.io/futuresyield/data/history/markets/<MARKET>.json`, one file per
market): one point per archived session that lists this exact symbol, by session date, labelled with the
lowest and highest yield and the first and last session date. Nothing is recalculated; a missing yield
breaks the line (never a 0, never the lowest or highest), and the few closes futuresyield captured after
midnight (whose `date` differs from their `market_date`) are left out, as a line under the chart says
("2 closes captured after midnight aren't shown."). The caption names the archive's latest day, e.g.
"End-of-day closes from futuresyield's history archive, latest 4 Dec 2026." The chart reads by touch as
a fund's price chart does: tapping it selects the nearest close with a published yield (a touch left or
right of the plot picks the first or last one, and a close without a published yield is never picked),
and dragging sideways scrubs along the line; a guide line and a larger dot mark the selection, and a line
above the chart reads its session date and published annual yield, written as the board writes yields,
e.g. `4 Dec 2026 · 35.44%` (before a selection it says "Tap the chart to read a close"; VoiceOver reads
"Annual yield on 4 Dec 2026: 35.44%"). Tapping the selected close again clears it. A refresh keeps the
selection while that close still has a published yield, and another contract opens with none. A mostly
vertical drag that starts on the chart still scrolls the screen and pulls to refresh, and leaves the
selection as it was. VoiceOver reads the chart as one adjustable element: its spoken summary, e.g.
"Annual yield at 24 closes from 27 Oct to 4 Dec 2026, lowest 31.18%, highest 36.76%", then the selected
close's read-out as the value, with the hint "Swipe up or down to read each close"; swiping up or down
steps to the next or previous close with a published yield and stops at either end. "History"
stays the section heading. Price shows the contract's published last price at each archived close the
same way: one point per archived session that lists the symbol, labelled with the lowest and highest
price in the market's `price_digits` (from the archive's latest day, as the board writes prices) and the
first and last session date. A missing price breaks the line, and the closes captured after midnight are
included (the price is what was published for that session; only a yield's days to maturity would be
counted from the wrong day), so the caption has no "captured after midnight" line. It reads by touch and
VoiceOver in the same way, e.g. `4 Dec 2026 · 52.1200` (VoiceOver: "Last price on 4 Dec 2026: 52.1200"),
with the spoken summary e.g. "Last price at 27 closes from 26 Oct to 4 Dec 2026, lowest …, highest …",
and a close without a published price is never picked. VoiceOver reads the switch's segments as "Yield
history" and "Price history". Switching clears the selection, and a refresh keeps it while that close
still has a published value in the view shown. The choice is saved on the device
(`vade.history.curve.v1`, the same for every contract and separate from the board's) and survives a
relaunch; a missing or corrupt value opens on Yield. On this screen, as on a fund, swiping back works from the left edge of the
screen only (iOS 26 would otherwise also go back on a sideways drag anywhere, including along the
chart). A contract with fewer than two published values in the view shown says "Not enough archived
closes yet." The archive is downloaded only when a contract of that market first opens (never by the board),
once per market while the app runs and again on the detail screen's pull to refresh, and saved on the
device (`vade.history.<MARKET>.v1`, e.g. `vade.history.USDTRY.v1`; a refused write is tolerated). The
section loads on its own: a spinner while it loads, "History unavailable." with "Try again" when the
download fails with nothing saved, and the saved chart with "Couldn't refresh, showing a saved copy."
when it fails with a saved copy; the rest of the screen never waits for it. Then, under a "Prices" heading last price, change, bid, ask,
premium and annualized premium; under "Session" open, high and low (in the market's price digits),
volume (every published digit, with the device's separators; a volume of 0 shows "0") and the
contract's update time, which can be an earlier session than the file's, so the values read next to
the time they belong to; under "Yield and maturity" daily, monthly and annual yield, maturity
date, days to maturity and status; and under "Data" the price source, each exactly as
published (a missing value shows "—"). Nothing is computed from the session values: no range, no
volume × price and no liquidity label, and `turnover_try` is not shown. A star in its header pins the
contract (or unpins it); pins are saved on the device (`vade.contracts.pins.v1`, each a market key plus
the contract's published symbol, e.g. `USDTRY` + `USDTRYZ2026`) and survive a relaunch. When the chosen
market has at least one pin, a "Pinned" section above its contract list (headed "All contracts") shows
those contracts with the same rows as the list, in the file's order; pins of other markets show when you
switch to them. A pinned symbol the current file doesn't list (an expired or dropped contract) stays
pinned, shows as "No longer listed" and opens the "This contract is no longer listed." screen, whose
star can unpin it. A market with no pins heads its contract list "Contracts" instead.

**Alerts.** Under a contract's History chart (outside its touch area), an "Alert" section sets one
annual-yield alert per contract: an Above/Below control, a threshold field (the decimal keypad, with the
device's decimal separator: `35,5` with a Turkish region, `35.5` with en-US; a grouping separator in the
wrong place or anything else that isn't a number can't be saved, and the reason shows under the field)
and explicit Save and Remove buttons. Alerts are saved on the device (`vade.alerts.v1`; a corrupt value
reads as no alerts, a refused write keeps them for the session) and shown in the app, with a local
notification only when the user turns on "Notify me" (below); there is no background fetch. Every snapshot the board loads (the saved copy at
launch, a background refresh, pull to refresh, the return to the foreground) is checked, every market's
alerts against the same `market.json`, so nothing extra is fetched. The published annual yield is
compared as is, strictly: "above 35" means greater than 35, "below" less than, and a yield exactly at
the threshold hasn't passed it; a `null` yield, a contract the file doesn't list, or a file not newer
than the last one checked changes nothing. The section's status says what Vade saw and when, with the
contract's published `updated_at` (or the file's `generated_at` when that is null), e.g. "Above 35.00%
since 11:20." and "Last checked 14:20 at 35.44%."; after the yield moves back between two loaded files,
"Not above 35.00% since 15:20 (above from 11:20)." and "Went from above to not above between 14:20 and
15:20."; and "Not checked yet." before a first check. A value that would read the same as its threshold
shows more digits (`35.435%` against `35.44%`). A fixed note says: "Vade checks only the data it loads,
so a move that reverses between checks isn't seen." On the board, an "Alerts" section below the
freshness banner lists every alert past its threshold in every market, not only the selected one, by
the file's market and contract order, e.g. `USDTRYZ2026 · above 35.00% · 35.44% at 14:20` (VoiceOver:
"USDTRYZ2026, above 35.00%, 35.44% at 14:20"); a row opens the contract, and the section is hidden when
nothing is past. A contract that leaves the file keeps its alert, and its no-longer-listed screen shows
it with Remove.

**Spot alerts.** Each market can also have one alert on its published spot price (`spot.last`). Under the
board's spot price a "Spot alert" button (with a bell; "Alert: above 51.0000" once one is set, and for
VoiceOver "Spot alert for USD/TRY" or "Spot alert for USD/TRY, above 51.0000") opens the market's spot
screen (`/spot/USDTRY`, titled "USD/TRY spot"): the spot price, its change and its published update time,
then a "History" section, then (for a market that publishes one) a "Past pace" section, then the same
"Alert" section as a contract, whose field asks for a price ("Enter a spot price, e.g. 51.5."). The History section charts the spot futuresyield published with each
archived session of the market (`spot.last` of each readable day in the same history archive as the
contract screens, late-captured closes included, a non-finite value a gap, never 0), in the archive's
latest `price_digits` with the device's separators, labelled with the lowest and highest price and the
first and last session date. Its caption says what the values are, e.g. "futuresyield's spot reference
at each end-of-day close, latest 1 Dec 2026.": the archived spot can be aligned to the futures' last
trade, so it isn't an independent daily close, and the live spot and its update time stay in the header.
It reads like a contract's History chart: a tap selects the nearest close with a published value
("1 Dec 2026 · 50.8367", "Tap the chart to read a close" before one), a horizontal drag scrubs, tapping it
again clears it, a mostly vertical drag still scrolls and pulls to refresh, and VoiceOver reads it as one
adjustable element ("Spot at 8 closes from 10 Nov to 1 Dec 2026, lowest 50.1823, highest 50.8367", then
"Spot on 1 Dec 2026: 50.8367" for the selected close) stepped with swipes up and down. There is no
Yield/Price switch. Opening the spot screen loads the archive through `ContractHistoryProvider`, so it
shares the cache and the download with the market's contract screens (the board still downloads none),
and its pull to refresh refreshes the archive too. The section has the same loading, "History
unavailable." with "Try again", saved copy and "Not enough archived closes yet." states as a contract's,
and the spot header and Alert section never wait for them.

The "Past pace" section shows the spot's pace futuresyield publishes over past windows
(`markets.<key>.spot_trend`; only USD/TRY publishes one, so EUR/TRY and XAU/TRY show no section and no
heading). A line under the heading says it is futuresyield's published pace over past windows, not a
forecast. Then the headline as the board writes annual yields, "26.18% / yr over a 30-day lookback",
over its published start and end ("11 Nov 2026 50.2368 → 11 Dec 2026 51.2062"), with "The fastest of
the windows futuresyield measured." when its `selection` is `highest_daily_factor` (any other or
missing selection shows no note); one row per published window in published order, "365-day lookback ·
20.19% / yr" over "11 Dec 2025 42.6046 → 11 Dec 2026 51.2062" (the spot in the market's `price_digits`
with the device's separators; each date, and the start price with its arrow, stay on one line), each
read by VoiceOver as one element ("365-day lookback: 20.19% a year, from 42.6046 on 11 Dec 2025 to
51.2062 on 11 Dec 2026."); and the published `source` as a caption. `lookback_days` is named as a
lookback, not a duration: futuresyield starts a window at the last close on or before that many days
back, so a weekend or holiday stretches the span (the dates show by how much). A window futuresyield
couldn't measure (published as `{"lookback_days": 365, "daily_factor": null}`) is left out. Values are shown as published: nothing is recomputed or subtracted from a yield,
and there is no carry or expected spot. The trend is read leniently (`readSpotTrend` in `schema.ts`, and
the same rules in Swift; dates must be `YYYY-MM-DD` dates that exist): a missing, `null` or malformed trend reads as none and a malformed window is
skipped, so it never turns the board into an error. Like the contract and fund screens, the
spot screen goes back by the left-edge swipe only. The spot header itself stays a VoiceOver heading, not a button. Spot alerts are saved with the
contract alerts in `vade.alerts.v1` and checked by the same rules on every loaded snapshot: strict
comparison, the spot's `updated_at` (or the file's `generated_at` when that is null), and a market the
file doesn't list or a file not newer than the last one checked changes nothing. Prices are written in
the market's `price_digits` with the device's separators ("Above 51.0000 since 11:20.", "Last checked
14:20 at 51.2345."), with more digits when typed so or when a value would read the same as its
threshold. The board's "Alerts" section lists spot alerts past their threshold too, in every market,
the spot before its market's contracts, e.g. `USD/TRY spot · above 51.0000 · 51.2345 at 14:20`; a spot
row opens the spot screen. A market that leaves the file keeps its spot alert, and its spot screen says
"This market is no longer listed." with the alert and Remove. A build from before spot alerts reads an
entry holding one as corrupt (no alerts).

**Alert notifications.** At the end of the "Alert" section, on every contract and spot screen, one
app-wide "Notify me" switch (saved on the device as `vade.alerts.notify.v1`, separate from the alerts;
a missing or corrupt value reads as off, a refused write keeps the choice for the session) turns on
local notifications. The app never asks for notification permission on its own: turning the switch on
asks the first time (the iOS prompt). If permission is denied, or later turned off in Settings, the
switch shows off with "Notifications are turned off for Vade in Settings."; allowing Vade again in
Settings brings it back on. A fixed note says "Vade only notifies when it loads new data while it's
running." With the switch on and permission granted, every snapshot Vade loads while running (the same
ones the alerts are checked against) that moves an alert from not past to past posts one notification,
e.g. "USDTRYZ2026 annual yield above 35.00%" with "35.44% in the 14:20 futuresyield data.", or "USD/TRY
spot above 51.5000"; values are the published ones with the device's separators. An alert's first
check, saving or replacing an alert, a move back to not past, or a file not newer than the last one
checked never notifies. Each notification's id is the alert and the time it was first seen past, so the
same crossing posted again replaces it rather than adding a second. Notifications show as banners in
the foreground too; Vade posts nothing while it isn't running (no background fetch). Tapping one opens
Vade on that alert's own screen (the contract's, or the market's spot screen), whose Alert section says
what Vade saw and when, even if a later refresh has moved the value back; a contract or market the file
no longer lists opens its "no longer listed" screen with the alert and Remove. A tap that launches Vade
opens that screen on the first frame, over the Futures tab, and a tap while Vade runs pushes it over the
open screen. Each notification carries the screen's path (`/contract/<MARKET>/<SYMBOL>` or
`/spot/<MARKET>`); a tap opens it only if it has exactly that shape with plain segments (letters,
digits, `.`, `_`, `-`, up to 32 each), and a notification without one, such as one posted by an older
build, just opens the app. They go through `modules/vade-native` (`UNUserNotificationCenter`), not
`expo-notifications`; the web build uses the browser's `Notification` API so the end-to-end tests can
drive the switch.

**Funds** lists every TEFAS fund in fund-returns' live `funds.json`
(`https://omertekin2002.github.io/fund-returns/data/funds.json`, about 1.7 MB, updated on weekdays
around 10:15 Istanbul time): code, name, umbrella, risk and one published return, exactly as
published. A search field filters the list by fund code or name: case and Turkish letters are ignored
(`deniz` finds `DENİZ`, `isik` finds `IŞIK`) and every word of the query must match; a query with no
match says so. A picker chooses the return horizon (1 mo, 3 mo, 6 mo, YTD, 1 yr, 3 yr or 5 yr): the
list sorts by that return, highest first and funds without one last, and each row shows it. Two rows
of chips filter the list: a fund type (umbrella, e.g. Para Piyasası), one at a time or "All types",
with the types read from the data and ordered by how many funds they have; and risk classes 1–7, any
number at once (with none selected every fund shows, including those with no published risk; with
any selected, funds with no published risk are hidden). Search, filters and horizon combine; while
any of them narrows the list it shows "N of 1,078 funds", and when nothing matches it says so and
offers "Clear filters", which keeps the query. With nothing narrowing it and no pins, the list is
headed "Funds". The tab opens on every fund by 1-year return; the
query, filters and horizon last only until the app is closed. Tapping a fund opens its detail
screen, titled with the fund code: the full name, umbrella and risk class, a chart of the fund's
published daily prices (about six months, one point per trading day, labelled with the lowest and
highest price and the first and last date; a missing price leaves a gap in the line, never a 0, and a
fund with fewer than two published prices says so instead), all seven published
returns (1 mo to 5 yr, in the picker's order) under a "Returns" heading, and under "Details" the fund
size in TRY with every published digit and the latest price with its date (the last entry of the fund's `prices`, dated by `priceDates`), each
exactly as published ("—" when missing). Tapping the price chart selects the nearest day with a
published price (a touch left or right of the plot picks the first or last one, and a day whose price
is missing is never picked), and dragging sideways scrubs along the line; a guide line and a larger dot
mark the selection, and a line above the chart reads its published date and price with every
published digit, e.g. `3 Dec 2026 · 3.803447` (before a selection it says "Tap the chart to read a
price"; VoiceOver reads "Price on 3 Dec 2026: 3.803447"). Tapping the selected day again clears it. A
refresh keeps the selection while that day still has a published price, and another fund opens with
none. A mostly vertical drag that starts on the chart still scrolls the screen and pulls to refresh,
and leaves the selection as it was. VoiceOver reads the chart as one adjustable element, as on the
board: its summary, then the selected day's read-out as the value, with the hint "Swipe up or down to
read each day"; swiping up or down steps to the next or previous day with a published price, never a
missing one. "Price history" is a heading. On this screen, swiping back works from the left edge of the
screen only (iOS 26 would otherwise also go back on a sideways drag anywhere, including along the
chart). Back returns to the list as it was: query, horizon, filters
and scroll position. A fund link whose code the current file doesn't list says "This fund is no
longer listed." and leads back to the tab. A star in the detail screen's header pins the fund (or
unpins it); pins are saved on the device and survive a relaunch. With at least one pin and no search
or filter active, a "Pinned" section above the full list (headed "All funds") shows the pinned funds
with the same row text and order as the list for the chosen horizon; a pinned code the current file
doesn't list stays pinned, shows as "No longer listed" and opens the no-longer-listed screen, whose
star can unpin it. While a search or filter narrows the list, the section is hidden. The list and the detail screen share one snapshot and one
refresh. The file is downloaded only once the tab (or a fund link) is first
opened, so using only the board never fetches it. The tab opens on the last copy it saved and
refreshes in the background, on pull to refresh and, once it has been opened, on return to the
foreground (so an app left open overnight picks up the morning file). A banner at the top of the tab
and of the detail screen, like the board's, says how old the file is (`fetchedAt`): "Up to date" while
it is at least as new as the latest weekday 10:15 Istanbul publication, or during the 3 hours after
that time (until 13:15, after fund-returns' 12:37 fallback run) the one before it; "Delayed" otherwise,
or when `fetchedAt` can't be read. So Friday's file stays up to date until Monday 13:15; Turkish public
holidays aren't known to the app and show as delayed. The banner also says when it is showing a saved
copy because the refresh failed.

Numbers use the decimal and grouping separators of the device's region settings, read once at launch
with `expo-localization` (`.` and `,` when they can't be read): with a Turkish region the board shows
`5.890,61`, `35,44%` and `+1,50%`, and a fund size `1.097.694.261,28 TRY`. Only the separators change:
every published digit, the `%`, signs, dates and words stay as they are. The examples here use `en-US`.

Every screen follows the iPhone's text size (Dynamic Type), from the default up to the largest
accessibility size (AX5), and re-lays out when it changes while the app is open (it reads
`fontScale` from `useWindowDimensions()`). At the accessibility sizes (AX1 and up, `fontScale` 1.6 or
more) rows put their value under their label, fund names and umbrellas wrap instead of being cut to
one line, the market switcher stacks its segments, the horizon picker and the risk chips wrap onto
more lines, and the Funds tab's search and filters scroll with the list so the list keeps room. The
charts keep their height; their labels grow with the text up to 1.6 times their size, with padding
that fits them, and the read-out line wraps and reserves room for its longest text so a selection
never moves the chart. A value, fund name or umbrella grows only as far as its longest word (a date,
a long number) still fits a line, so nothing breaks mid-word. A few things cap their growth: the fund
type chips at twice their size (they scroll sideways), the detail screens' header star at XXXL (the
navigation bar doesn't grow), and the tabs' header title keeps its size, as iOS's own bar titles do.
At the default size every screen looks as it did before.

For VoiceOver, every screen reads in its visual order, and its sections are headings the rotor can
jump between: on the board the spot price, the chart's title and the contract list ("Contracts", or
"Pinned" and "All contracts"); on the Funds tab the list ("Funds", or "Pinned" and "All funds", while
no search or filter narrows it); on a fund the name (read with its umbrella and risk as one element),
"Price history", "Returns" and "Details"; and on a contract "History", "Alert", "Prices", "Session", "Yield and maturity" and
"Data"; on a spot screen the spot price, "History", "Past pace" (when published) and "Alert" (and on the board "Alerts" while an alert is past its threshold). The headings use the section header style and wrap at large text sizes. Each filter chip
says its group: "Risk class 3", "Fund type: Para Piyasası Şemsiye Fonu, 2 funds" (the visible chip
still says "3" or "Para Piyasası"). When the query, a chip or the horizon changes, VoiceOver
announces the result once the list settles (about 0.75 s after the last change, so a typed word
is announced once, not per letter): the count line ("12 of 1,078 funds"), the no-match text, or the
whole list's size ("1,078 funds") once nothing narrows it. The count line and the no-match text are
also polite live regions (`aria-live="polite"` on the web build).

## Layout

- `src/app/`: Expo Router screens: `_layout.tsx` sets the device's number separators, is the root Stack and mounts `MarketProvider`,
  `FundsProvider`, `PinsProvider`, `ContractPinsProvider`, `AlertsProvider` and `ContractHistoryProvider`; `(tabs)/_layout.tsx` holds the two tabs, `(tabs)/index.tsx` the futures board (at
  `/`) and `(tabs)/funds.tsx` the fund list (at `/funds`); `spot/[market].tsx` is a market's spot screen
  with its history chart and spot alert (at `/spot/USDTRY`); `contract/[market]/[symbol].tsx` is a
  contract's detail screen and `fund/[code].tsx` a fund's (at `/fund/AAL`), both on the root Stack and
  both with the pin star in their header. All three go back by the left-edge swipe only
  (`fullScreenGestureEnabled: false`), so a sideways drag along their charts reads them.
- `src/components/`: React Native components for the screens (`MarketSwitcher`, `SegmentedControl` (the
  segments `CurveSwitcher` and the alert's Above/Below share), `AlertEditor` (the "Alert" section of a
  contract's screen and of a market's spot screen), `TriggeredAlerts` (the board's "Alerts" section), `FreshnessBanner` (the
  board's and the fund screens' freshness banner),
  `SpotHeader`, `CurveSwitcher` (the Yield/Price control on the board and in a contract's history), `YieldCurve` and `PriceCurve` (the
  board's yield and price curves, both drawn by `TermCurveChart` with `react-native-svg`), `PriceChart`
  (a fund's price history, drawn the same way, with the same touch read-out), `ContractRow`,
  `DetailRow` (a detail screen's row), `FundRow`, `PinnedFunds` (the Funds tab's Pinned section),
  `PinnedContracts` (the board's), `PinnedSection` (the headers and the "No longer listed" row both
  share), `SectionHeader` (the section heading style the Pinned sections, the tabs' list headings and
  the detail screens' groups share), `ContractHistory` (a contract's "History" section, its Yield/Price
  switch and its states) and `SpotHistory` (a spot screen's "History" section), both drawing
  `HistoryChart` (the chart, its read-out line and caption, with the same touch read-out and adjustable
  chart as `PriceChart`; `HistoryChart.native.tsx` on iOS) and `HistoryStatus` (the loading and
  unavailable states), `LineChartSvg` (the dated line chart `PriceChart` and `HistoryChart` both draw), `PinButton` (the detail screens' star), `HorizonPicker` (the Funds tab's return horizon), `FundFilters` (the Funds
  tab's fund type and risk chips), `SpotPace` (a spot screen's "Past pace" section), `TabIcons`, and
  `MarketStatus` for the loading and error states).
- `src/hooks/`: React hooks that wire the pure logic to the platform (`useMarket.tsx`: AsyncStorage,
  `fetch`, AppState, held once in `MarketProvider` so every screen shares one snapshot and one
  refresh; `useMarketPreference`: the remembered market; `useCurvePreference`: a remembered Yield/Price choice, the board's or the history chart's; `useSeenYields`: the board's per-visit baseline of the yields last shown, latched per market and saved as each snapshot shows, only while the board is focused and the app is in the foreground; `useFunds.tsx`: the fund data, held once in
  `FundsProvider` for the Funds tab and the fund detail screen, loaded only when one of them
  first opens, and refreshed on return to the foreground (AppState) only after that; `usePins.tsx`: the
  pinned funds and contracts, held once in `PinsProvider` and `ContractPinsProvider` so a star toggled
  on a detail screen shows on its tab after Back, each reading only its own key and never `funds.json`
  or `market.json`; `useContractHistory.tsx`: each market's history archive, held once in
  `ContractHistoryProvider` so every contract of a market and its spot screen share one download, loaded
  only when one of its contracts or its spot screen first opens; `useAlerts.tsx`: the contract and spot alerts, held once in `AlertsProvider`, which
  checks every snapshot `MarketProvider` delivers, saves the state only when it changes and posts the
  notifications for alerts that just went past (with the "Notify me" switch in `useAlertNotify.ts`); `useFeed`: the cache-then-refresh wiring both share; `useChartTouch`: the tap, scrub
  and scroll handling every chart's touch read-out shares (the board's curves, a fund's price chart and
  a contract's history chart), and the adjustable VoiceOver props
  (`chartAdjustableProps`) that step through the same selection; `useTextScale`: the device's text size and
  the layout rules of `text-scale.ts` for it; `useResultsAnnouncement`: the Funds tab's VoiceOver
  announcement of its result, through `announcer.ts`).
- `src/data/http.ts`: the download every feed shares: a 10 s timeout and the typed network, timeout
  and HTTP errors.
- `src/data/market/`: futuresyield's `market.json`: the typed reader (`schema.ts`, schema version 4),
  the fetch with a 10 s timeout and typed errors (`fetch.ts`, which holds the URL), the offline cache
  (`cache.ts`, a versioned AsyncStorage key), one refresh (`load.ts`), the market the user chose
  (`preference.ts`, its own versioned key), the curve the board draws and the one a contract's history chart shows (`curve-preference.ts`, keys
  `vade.board.curve.v1` and `vade.history.curve.v1`, `yield` or `price`; anything else reads as `yield`) and the pinned contracts (`contract-pins.ts`, key
  `vade.contracts.pins.v1`, `{ market, symbol }` pairs, each once, oldest pin first; a corrupt or
  unreadable entry reads as no pins and a refused write keeps the pin for the session), the contract
  and the contracts' annual yields as the board last showed them (`seen-yields.ts`, key
  `vade.board.seen.v1`, one `{ generatedAt, yields }` entry per market key; a corrupt or wrong-shaped
  value reads as nothing seen and a refused write returns `false`), the contract
  and spot alerts (`alerts.ts`, key `vade.alerts.v1`, one per market + symbol and one spot alert per
  market, each with its direction, threshold and last seen state; edits before hydration are replayed and writes are serialized), the
  alerts' "Notify me" switch (`alert-notify.ts`, key `vade.alerts.notify.v1`, off unless saved on), and
  futuresyield's end-of-day history archive: the reader (`history.ts`, file schema version 1, each
  archived day read with `schema.ts`'s market reader; another file version is an
  `UnsupportedHistorySchemaError`, a malformed top level or another market's file an
  `InvalidHistoryDataError`, and a malformed day or one in another snapshot schema is skipped) and its
  URL, fetch, cache (`vade.history.<MARKET>.v1`) and one refresh (`history-load.ts`).
  `fixtures/history.USDTRY.trimmed.json` is a trimmed real copy of the USD/TRY archive for tests
  (8 days, including two captured after midnight, and 3 unchanged contracts, one with a null yield and
  one listed on a single day). `fixtures/market.v4.json` is a copy of
  `https://omertekin2002.github.io/futuresyield/data/market.json` used by tests only; the app never
  shows it.
- `src/data/funds/`: fund-returns' `funds.json`, mirroring `src/data/market/`: the reader
  (`schema.ts`, which has no schema version to check: a malformed top level is an
  `InvalidFundsDataError`, a single malformed fund is skipped; each fund's `prices` are kept as a
  series of `{ date, price }` points dated from the top-level `priceDates`, with a missing price as
  `null`, plus the latest price on its own; a malformed or mismatched `prices`/`priceDates` reads as
  no history, never an error), the fetch (`fetch.ts`, which holds the
  URL), the cache (`cache.ts`, key `vade.funds.v1`; a refused write, e.g. a full localStorage, is
  tolerated), one refresh (`load.ts`) and the pinned fund codes (`pins.ts`, key `vade.funds.pins.v1`,
  each code once, oldest pin first; a corrupt or unreadable entry reads as no pins and a refused write
  keeps the pin for the session). `fixtures/funds.trimmed.json` is a trimmed real copy of the
  live file for tests (12 unchanged funds, `prices` and `priceDates` cut to their last 5 values; see
  `funds.test.ts`).
- `src/lib/`: pure TypeScript logic with no React Native imports (formatting, the number separators
  every formatter uses in `separators.ts` (set from the device in `src/app/_layout.tsx`), board text, the board's
  freshness and the banner both feeds share in `freshness.ts`, the fund data's freshness rule and
  banner in `funds-freshness.ts`,
  the loading/error/offline reducer every feed shares in `load-state.ts`, the board's view of it in
  `market-state.ts`, the fund list's search, type and risk filters, return horizons, order, rows, list heading, spoken result and view in `funds.ts`, which market the board shows in
  `market-select.ts`, the scale maths both charts share (padded y range, grid steps, label spacing) in
  `scale.ts`, the touch read-out every chart shares (nearest drawn point, tap/scrub/scroll, the next or previous
  point for a VoiceOver swipe) in
  `chart-touch.ts`, the yield curve's points, scaling, spoken summary and read-out text in `curve.ts` (whose layout across
  maturities the price curve shares), the price curve's points, spot line, spoken summary and read-out
  text in `price-curve.ts`, a fund's price
  chart layout (a line that breaks at missing prices), spoken summary and read-out text in `price-chart.ts`, a
  contract's history (the yield and price series from the archive, the measure each view labels and reads
  with, and the spot screen's spot series, measure and caption, its chart layout, spoken summary, read-out text, selectable closes, caption and per-market load
  state) in `contract-history.ts`, the
  contract detail screen's lookup and rows (in their headed groups) in `contract-detail.ts`, and the
  fund detail screen's in `fund-detail.ts`, the wait before a screen reader announcement (one per
  settled change) in `announcer.ts`, which board rows show an earlier published yield ("was …% / yr", by
  formatted text, never a difference) in `seen-yields.ts`, which board rows say when their contract last
  traded ("Last update Fri 18:09", by Istanbul day against `market_date`) in `last-update.ts`, the "Past pace" section's headline, window
  rows, VoiceOver labels and source caption in `spot-pace.ts`, the Funds tab's Pinned section's rows and the pin button's text in `pins.ts`, the board's Pinned
  section's rows in `contract-pins.ts`, the contract and spot alerts' threshold parsing, strict check of each
  snapshot, status lines, board rows and spot alert button in `alerts.ts`, which alerts a snapshot just
  moved past and their notifications' text, ids and paths in `alert-notifications.ts`, the path a tapped notification may open in `alert-path.ts`, the live-feed contract check in `feed-contract.ts`, and how
  layouts follow the text size (`fontScale` to stacked rows, chart label size and padding, read-out
  line height, whole-word caps) in `text-scale.ts`).
- `scripts/check-feeds.ts`: `npm run check:feeds`, the live-feed check the Feeds workflow runs.
- `scripts/check-native-parity.ts`: `npm run check:parity`, the check that the Swift market parser and
  `parseMarketSnapshot` agree on `fixtures/market.v4.json` and the edge cases in
  `src/data/market/fixtures/parity/` (comparison in `src/data/market/parity.ts`), and that the Swift
  funds archive and `parseFundsSnapshot` with `sortFundsBy` agree on `fixtures/funds.trimmed.json`
  and the edge cases in `src/data/funds/fixtures/parity/` (comparison in `src/data/funds/parity.ts`),
  and that the iOS Funds list (`VadeFundsListModel.content`, its row text and the ported text rules)
  shows what `src/lib/funds.ts` and `pins.ts` build, on each case in
  `src/data/funds/fixtures/list/cases.json` (comparison in `src/lib/funds-list-parity.ts`).
  The Swift harness is in `modules/vade-native/parity/`. It needs Swift: the Native parity workflow
  runs it on macOS.
- `e2e/`: the Playwright suite (`*.spec.ts`, Chromium) that drives the static web build in `dist/`,
  with `market.json`, `funds.json` and the history archive answered from the committed fixtures, the browser clock fixed and other network
  requests blocked (`fixture.ts`); `serve.ts` serves `dist/` on 127.0.0.1 for it. The browser locale
  is `en-US` (`playwright.config.ts`); `locale.spec.ts` runs the app in `tr-TR`.

Everything except `src/app/`, `src/components/` and `src/hooks/` is pure TypeScript, tested with `node --test`.

## Checks on Linux

Needs Node 24 (the tests use Node's built-in TypeScript type stripping).

```bash
npm ci
npm run typecheck   # tsc --noEmit
npm test            # node --test on src/**/*.test.ts
npm run doctor      # npx expo-doctor
npm run export      # expo export -p ios -p web: iOS Hermes bundle and static web build in dist/
npx playwright install chromium   # once
npm run e2e         # Playwright on the web build in dist/ (run `npm run export` first)
npm run check:feeds # download the live market.json, funds.json and history archives and check they still fit the readers
npm run check:parity -- --typescript-only  # the TypeScript side of the Swift parity check (the comparison needs swiftc; see AGENTS.md)
npm start           # dev server (expo start)
```

CI (`.github/workflows/ci.yml`) runs the same steps, then the e2e suite on the web build, on every pull
request and on pushes to `main` and `agent/improvements`, and uploads the Playwright report when it
fails. The web build exists only for headless tests; it is not a release target.

The tests only use committed fixtures, so they stay green when a live feed changes shape. The Feeds
workflow (`.github/workflows/feeds.yml`) covers that: on weekdays at 09:00 UTC (12:00 Istanbul,
after fund-returns' morning run), on manual dispatch, and on pull requests that touch `src/data/`,
`src/lib/feed-contract.ts`, `src/lib/contract-history.ts`, `scripts/check-feeds.ts` or the workflow,
it runs `npm run check:feeds`.
That downloads the live files with the app's own fetches and runs them through its readers and
`src/lib/feed-contract.ts`: `market.json` must be accepted (schema version 4), keep USD/TRY, EUR/TRY
and XAU/TRY in `markets` and `market_order`, each with contracts and at least one published annual
yield, and publish a spot pace (`spot_trend`) for USD/TRY that the reader reads whole (a trend the
lenient reader drops, or a measured window it skips, fails here instead of quietly hiding the "Past pace"
section); `funds.json`, which has no schema version, must be accepted, list at least 800 funds with
almost none skipped, and keep each field (1-month and 1-year return, risk, umbrella, size, latest
price, a chartable price history) on at least a floor share of funds, set well below the live
values, so a renamed key fails instead of showing "—" everywhere. futuresyield's history archive
(`data/history/markets/USDTRY.json`, `EURTRY.json` and `XAUTRY.json`, one report each) must be
accepted (file schema version 1, the right market), keep at least 20 readable days with almost none
skipped by the reader, have a published annual yield and last price on its latest day, and list a
contract on that day whose yield and price series can each draw a History chart (two or more
published values); each file, as served, must stay under a 2,000,000-byte ceiling, since the app
downloads and caches a market's whole archive when a contract opens. It prints a report per feed with the measured
numbers (and each archive's size) and each file's age (an old file is not a failure), and exits non-zero on any problem,
saying whether a download failed (network, timeout, HTTP status) or the format changed.
`FEEDS_MARKET_URL`, `FEEDS_FUNDS_URL` and `FEEDS_HISTORY_BASE_URL` (the folder holding
`<MARKET>.json`) override the URLs. A failed scheduled run emails the
owner. GitHub only runs scheduled workflows from the default branch, so the weekday runs start once
the workflow is on `main`.

## Building for iOS

The `ios/` folder is generated (Continuous Native Generation) and is not committed; configure native
behaviour in `app.json`.

- **Limrun, from Linux:** with your `LIM_API_KEY` set in the environment, run
  `npx -y lim xcode build . --configuration Release`.
- **On a Mac with Xcode:** `npx expo run:ios`.

The iOS build workflow (`.github/workflows/ios.yml`) compiles the native layer, which the Ubuntu
checks above never build. On a macOS runner (image `macos-26`, Xcode 26.6 selected through
`DEVELOPER_DIR`) it runs `npx expo prebuild -p ios --clean --no-install`, checks that
`plugins/withFastLaunch.js` left its `@generated begin`/`end` blocks in `AppDelegate.swift`,
`SceneDelegate.swift` and the `Podfile`, runs `pod install`, then a Release `xcodebuild` of the
`Vade` scheme for the iOS Simulator (arm64, code signing off), which bundles the JavaScript through
Hermes and compiles `VadeNative`; a last step checks that every Swift file in
`modules/vade-native/ios` shows up in the build log. It catches a Swift error, a plugin anchor Expo
moved, or a pod left out of autolinking that native code still imports. It runs on pull requests
that touch `modules/`, `plugins/`, `package.json`, `package-lock.json`, `app.json`,
`index.native.js`, `metro*.js` or the workflow (not on TypeScript-, test- or docs-only changes), on
pushes to `main` and `agent/improvements`, and on manual dispatch, and it uploads the last 2,000
lines of the build log when it fails. It doesn't run the app: a Limrun build is how a change is
seen running on a simulator.

The Native parity workflow (`.github/workflows/parity.yml`) runs `npm run check:parity` on the same
runner image and Xcode: it compiles the harness in `modules/vade-native/parity/` with
`modules/vade-native/ios/VadeMarketParser.swift` and `VadeFundsArchive.swift` (no copies). For the
market feed it checks that the Swift parser and `parseMarketSnapshot` return the same snapshot for
each fixture; for the funds feed, that the archive `VadeFundsBuilder` writes reads back (through
`VadeFundsArchive`'s accessors) the same funds, fields, price series and lookups as
`parseFundsSnapshot`, and the same seven horizon orders as `sortFundsBy` plus the order by code.
On both, Swift must decline (hand the file to JavaScript) or call invalid a file the TypeScript
reader rejects, and read, decline or call invalid each fixture as its folder's `cases.json` records.
Then, for each Funds list case (a funds file and a search, horizon, filters, pins and separators), it
checks that `VadeFundsListModel.content` shows the same header, count line, Pinned section, rows,
no-match text and row text as the TypeScript list functions, and that the ported text rules (search
folding, percent, count and number text, the no-match text) agree on a table of inputs, with `.`/`,`
and `,`/`.` separators.
It runs on pull requests that touch `modules/`, `src/data/market/`, `src/data/funds/`,
`src/lib/funds.ts`, `format.ts`, `pins.ts`, `contract-pins.ts`, `separators.ts`,
`funds-list-parity.ts`, the script, `package.json` or the workflow, on pushes to `main` and
`agent/improvements`, and on manual dispatch. See AGENTS.md for what a failure means.
