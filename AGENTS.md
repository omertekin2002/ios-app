# Notes for coding agents

[README.md](README.md) describes the app, the source layout and the checks that run on Linux
(`npm run typecheck`, `npm test`, `npm run export`, `npm run e2e`). This file adds what those checks
don't cover.

## The iOS build in CI

`.github/workflows/ios.yml` runs `expo prebuild`, `pod install` and a Release simulator
`xcodebuild` on a macOS runner (image `macos-26`, Xcode 26.6), so a pull request that touches
`modules/`, `plugins/`, `package.json`, `package-lock.json`, `app.json`, `index.native.js` or
`metro*.js` fails when the Swift in `modules/vade-native/ios` doesn't compile, when
`plugins/withFastLaunch.js` can't find its anchors in Expo's template, or when native code imports a
pod that autolinking leaves out. Pull requests that touch only `src/`, tests or docs don't run it.
On a failure, read the job's annotations, or the `ios-build-log` artifact (the last 2,000 lines of the
`xcodebuild` output). The job only compiles: to see a change running on iOS, use Limrun as below.
A new Xcode means changing `DEVELOPER_DIR` in the workflow, and a new runner image `runs-on`.

## The Swift and TypeScript readers must agree

On iOS, `market.json` is first read by the Swift parser in
`modules/vade-native/ios/VadeMarketParser.swift`; the app's TypeScript reader (`parseMarketSnapshot`
in `src/data/market/schema.ts`) only sees files the Swift parser declines. `funds.json` is never read
by `parseFundsSnapshot` on iOS unless Swift declines it: `VadeFundsBuilder.build`
(`modules/vade-native/ios/VadeFundsArchive.swift`) reads it and writes `funds_native.bin`, which the
Funds list and the fund screen read directly. Everything on Linux runs the TypeScript readers, so
`npm run check:parity` (`scripts/check-native-parity.ts`, run by `.github/workflows/parity.yml` on
macOS) compares the two for both feeds:

- It compiles the harness in `modules/vade-native/parity/` (`main.swift` and the files next to it)
  with `VadeMarketParser.swift` and `VadeFundsArchive.swift` from where they are (never copies), and
  runs it as `vade-parity market <files>`, `vade-parity funds <files>` and
  `vade-parity funds-list <cases.json>`.
- **Market.** For each input the harness prints the snapshot as `MarketObjects.snapshotDictionary`
  maps it, or `DECLINED`. The Node side runs `parseMarketSnapshot` on the same bytes, decoded as `fetch`
  decodes them, and both are compared in one canonical form (`src/data/market/parity.ts`: sorted
  keys, numbers as JavaScript prints them, `-0` kept).
- **Funds.** For each input the harness runs `VadeFundsBuilder.build`, opens the archive with
  `VadeFundsArchive` as the app does, and prints, through the archive's own accessors, `fetchedAt`,
  `skipped`, `priceDates`, every fund's fields in file order (code, name, umbrella, risk, size, the
  seven returns, the latest price, the price series and the position `index(ofCode:)` finds), and
  the eight order tables as `<code>@<position>` lists; or `DECLINED` (`.unsupported`: the app reads
  the file in JavaScript) or `INVALID` (`.invalidJSON`: the app reports the file as not JSON). The
  Node side builds the same shape from `parseFundsSnapshot`, `sortFundsBy` for each horizon,
  `fundByCode`, and UTF-8 code order (`src/data/funds/parity.ts`). A missing value is `null` on
  both sides, never `0`.
- Inputs: each feed's sample (`src/data/market/fixtures/market.v4.json`,
  `src/data/funds/fixtures/funds.trimmed.json`) and every file in its `fixtures/parity/` folder.
  Each edge case's name starts with `accept-` or `reject-` (what the TypeScript reader does with
  it) and has an entry in that folder's `cases.json` saying what it covers and what Swift does with
  it: `"swift": "same"` or `"decline"` for an `accept-` case; for the funds feed a `reject-` case
  also records `"decline"` or `"invalid"` (a market `reject-` case has none). The feed's
  `parity.test.ts` checks the names and entries on Linux. To add one, write the file, add its
  `cases.json` line, and run `npm test` and `npm run check:parity -- --typescript-only`. Pass
  `--feed market` or `--feed funds` to check one feed, as you must when naming files.
- **A failure means the iPhone would show something the app's own reader wouldn't**: either the
  two read different values (the output names the first differing field, e.g.
  `markets.USDTRY.contracts[0].bid`, or `funds[3] (AAL).returns."1y"` and `orders."1y"[5]` with the
  fund's code, with both values), or Swift accepts a file the TypeScript reader rejects, or Swift's
  funds builder calls a file the TypeScript reader accepts invalid JSON (the app would show an error
  instead of the funds), or Swift's outcome on a fixture isn't the one `cases.json` records (and
  each feed's sample must always be `same`). Fix the Swift side; the TypeScript reader is the
  reference. Declining is allowed in the app, which then reads the file in JavaScript (slower but
  correct), so a new decline is a choice to record in `cases.json`, not a failure to hide: a parser
  change that starts declining the files that test its accept path would otherwise test nothing.
- To run the comparison on Linux, use the `swift:6.2-noble` Docker image with this machine's Node
  mounted in. It checks against Linux Foundation, so the macOS job stays the gate:

  ```bash
  docker run --rm -v "$PWD":/src:ro -v "$(readlink -f "$(which node)")":/usr/local/bin/node:ro \
    -w /src swift:6.2-noble node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/check-native-parity.ts
  ```
- The comparison runs on Node's V8, but the app's JavaScript runs on Hermes. `accept-impossible-date`
  (and the funds feed's `accept-fetched-at-impossible-date`) shows where they can differ: Node's
  `Date.parse` rolls 30 February over, Swift declines it.
- The market harness checks the dictionaries, not the JavaScript objects the app builds
  (`MarketObjects.snapshot`, which needs ExpoModulesCore). `src/data/market/native-mapping.test.ts`
  reads the Swift source on Linux and checks, for the snapshot, market, spot and contract objects,
  that both builders set the same fields from the same values, each from the parsed value of the same
  name, and that they name exactly the fields `parseMarketSnapshot` returns on that object. Keep both builders' `"field": value` and
  `setProperty("field", value: …)` shapes, or update that test with them.
- **Funds list.** After the funds feed, the harness's `funds-list` mode (`FundsList.swift`) reads
  `src/data/funds/fixtures/list/cases.json`. Each case names a funds file (the sample or a parity
  fixture Swift reads, `"swift": "same"`), and a filter: `query`, `horizon`, `umbrella`, `risks`,
  `pinned` codes in pin order, and `separators` (each optional; the defaults are no filter, `1y`
  and `.`/`,`). Swift builds and opens the archive and runs `VadeFundsListModel.content`; the Node
  side (`src/lib/funds-list-parity.ts`) runs `fundRowsOf`, `pinnedRowsOf`, `fundsListHeadOf`,
  `fundCountText`, `noMatchText` and `hasActiveFilters` as `FundsList.tsx` does. Both print the
  head items (headers with their test ids and spacing, the count line, pinned funds, pinned codes
  the file doesn't list with their status and VoiceOver label), the shown rows as
  `<code>@<position>` in order, `emptyText`, `showsClearFilters`, the fund count, and every shown
  and pinned row's text (`rowText` against `fundRowOf`: code, name, umbrella, risk, return text and
  value, horizon label, VoiceOver label). Then the file's `text` table runs the ported text rules on
  their own, once per separator set: `foldedUTF8` against `foldForSearch`, `percentText` against
  `formatPercent`, `fundCountText` on `[shown, total]` pairs, `jsNumberText` against `String(number)`, and `noMatchText`.
  A failure names the case (or `text rules` and the separators) and the first differing field, e.g.
  `sample-pins: DIFFERS at head[1].fund` or `noMatch[2] (query "   ", no filters).text`, with both
  values. Fix the Swift side.
- To add a list case, add a line to `cases.json`'s `cases` with a unique `name` and an `about` line
  saying what it covers; to test a new input of a text rule, add it to the `text` table. A case that
  needs other funds can use a new `accept-` fixture in `fixtures/parity/` (with its `cases.json`
  entry there, so the funds check reads it too). Run `npm test` (`src/lib/funds-list-parity.test.ts`
  checks every case's file and `about` line, and that the cases still cover each scenario it lists)
  and `npm run check:parity -- --typescript-only --feed list`. `--feed list` runs only the list.
- The list check covers what the rows and the text above and in place of them say, not
  `VadeFundsListView`'s UIKit layout (row heights, `FundsListMetrics`, `wholeWordCap`,
  `widestWordEms`, colours), which needs UIKit: check that on Limrun.

## Testing on an iOS simulator with Limrun

The Playwright suite drives the web build, which renders through React Native Web, so text layout,
list virtualization and the native tab bar can differ from what an iPhone shows. To see a change on
real iOS from Linux, build it on a Limrun Xcode sandbox and run it on a Limrun cloud simulator with
the `lim` CLI (run through `npx`, no install needed). This flow was last run end to end on
2026-12-04 with lim 0.70.0: a Release build took about two minutes, and the app opened on the
board and switched to Funds.

### Before you start

- **Auth.** `npx -y lim whoami` should print an identity. The API key is saved in
  `~/.lim/config.yaml` by `npx -y lim login` or `npx -y lim set-api-key`; `LIM_API_KEY` in the
  environment overrides it. Never print the key, and don't dump `~/.lim/last-instances.json`: it
  holds session tokens.
- **Run every `lim` command from the repo root.** lim remembers the last instances it created per
  directory, and commands without `--id` use those. Pass `--id` when more than one exists.
- **Reuse before you create.** `npx -y lim ios list` and `npx -y lim xcode list` show what is
  running; reuse a `ready` instance labelled `repo=ios-app`.
- **Don't use `lim run`.** When it doesn't recognise a project it scaffolds a Limrun sample app
  instead of building this one.

### 1. Create a simulator and an Xcode sandbox

```bash
npx -y lim ios create --display-name vade-preview --label repo=ios-app \
  --inactivity-timeout 15m --no-open
# prints ID: ios_..., and a Console URL: https://console.limrun.com/stream/ios_...

npx -y lim xcode create --display-name vade-build --label repo=ios-app \
  --inactivity-timeout 15m --attach --simulator-id <ios_... from above>
```

The Console URL is a live view of the simulator; give it to the user if they want to watch.
`--no-open` stops lim from opening it in a browser on this machine. Both instances delete
themselves after 15 minutes without a command.

### 2. Build and install

```bash
npx -y lim xcode build . --configuration Release 2>&1 | tail -40
```

This uploads the local working tree, runs `expo prebuild` and CocoaPods on the sandbox (`ios/` is
generated and not committed), builds, and installs the app on the attached simulator. The output
is thousands of lines; success ends with `Build Succeeded` and `Installed to simulator`. A Release
build bundles the JavaScript into the app, so no Metro dev server is needed.

After a native dependency change (a new native module in `package.json` or a plugin in
`app.json`), the sandbox can keep its old `ios/` folder and stale prebuilt XCFrameworks, and the app
crashes at launch with dyld `Symbol not found`. Remove the folder and rebuild clean:

```bash
npx -y lim xcode run -- rm -rf ios
npx -y lim xcode build . --configuration Release --clean
```

### 3. Launch and drive the app

```bash
npx -y lim ios launch-app io.github.omertekin2002.vade --mode RelaunchIfRunning -d
npx -y lim ios screenshot /path/to/board.png
npx -y lim ios element-tree --visible-only           # find labels to tap
npx -y lim ios tap-element --ax-label-contains Funds
```

- Pass `-d` (`--detach`) to `launch-app`. Without it, the command streams the app's log and never
  exits.
- The board and the fund list load over the network, so wait a few seconds after launching or
  switching tabs before taking a screenshot.
- `tap-element` selects by `--ax-label`, `--ax-label-contains` or `--ax-unique-id`; read the values
  from `element-tree`. `npx -y lim ios --help` lists the other commands (`scroll`, `type`,
  `open-url`, `app-log`, `record`, ...).
- `press-key enter` does not fire React Native's `onSubmitEditing`; tap the keyboard's Done key
  (`--ax-unique-id Done`) instead.

### Checking a text size (Dynamic Type)

```bash
npx -y lim ios simctl -- ui booted content_size accessibility-extra-extra-extra-large   # AX5
npx -y lim ios terminate-app io.github.omertekin2002.vade
npx -y lim ios launch-app io.github.omertekin2002.vade -d
# ... screenshots ...
npx -y lim ios simctl -- ui booted content_size large                                   # back to the default
```

`npx -y lim ios simctl -- ui booted content_size` with no size prints the current one. Terminate
the app and launch it again after changing the size: `launch-app --mode RelaunchIfRunning` kept the
old size in a run on 2026-12-05. `scroll` moves less than its `--amount` suggests, so use several
calls to reach the bottom of a long screen, and read `element-tree --visible-only` to check that a
label's whole text is there.

### Checking an adjustable element (VoiceOver)

The board's curves and a fund's price chart are adjustable: VoiceOver steps through their points with
a one-finger swipe up or down. Read one with `element-tree` and step it with `perform`, whose
`incrementElement` and `decrementElement` actions send the same accessibility increment and decrement
VoiceOver does:

```bash
npx -y lim ios element-tree --visible-only     # the chart: Adjustable trait, its summary as the label, the read-out as the value
npx -y lim ios perform --action 'type=incrementElement,selector={"AXLabel":"<the chart'"'"'s label>"}'
npx -y lim ios perform --action 'type=decrementElement,selector={"AXLabel":"<the chart'"'"'s label>"}'
```

`AXUniqueId` works as the selector too (`{"AXUniqueId":"yield-curve"}`, `price-curve` or
`price-chart`), which avoids quoting the long label. In `element-tree` an adjustable chart shows
`"traits": ["Adjustable", ...]` (role `AXSlider`), its summary as `AXLabel`, the hint as `help`, and
the selected point's read-out as `AXValue` (`null` with nothing selected). The first increment
selects the first point and the first decrement the last; the read-out line above the chart and the
guide line follow, so a screenshot shows the same point. Checked this way on 2026-12-05 with lim
0.70.0: stepping the yield curve, the price curve and a fund's chart, and clamping at each end.
`perform` also takes `-f <file>.json` with `touchDown`, `touchMove` (with `wait` actions between
them) and `touchUp` to scrub along a chart by touch. In that run, moves without `wait` actions
between them read as a tap, and the same 24 moves passed as repeated `--action` flags were rejected
with a usage error.

### 4. Clean up

```bash
npx -y lim xcode delete <xcode_...>
npx -y lim ios delete <ios_...>
```

Delete both when you are done, unless the user is still watching the simulator. A deleted Xcode
sandbox can stay listed as `ready` for about 30 seconds while it saves its disk snapshot.
