/**
 * `npm run check:parity`: checks that the iOS app's Swift readers and the app's TypeScript readers
 * agree on every fixture, for both feeds:
 *
 * - **market**: the Swift market parser (`modules/vade-native/ios/VadeMarketParser.swift`) and
 *   `parseMarketSnapshot` (`src/data/market/schema.ts`), on `market.v4.json` and the edge cases in
 *   `src/data/market/fixtures/parity/`.
 * - **funds**: the Swift funds archive (`VadeFundsBuilder.build`, then `VadeFundsArchive`'s
 *   accessors, in `modules/vade-native/ios/VadeFundsArchive.swift`) and `parseFundsSnapshot`
 *   (`src/data/funds/schema.ts`) with `sortFundsBy` (`src/lib/funds.ts`), on `funds.trimmed.json`
 *   and the edge cases in `src/data/funds/fixtures/parity/`: every field of every fund, and the
 *   seven horizon orders and the order by code.
 * - **list** (run after the funds feed): what the iOS Funds tab shows for a filter
 *   (`VadeFundsListModel.content` and `VadeFundsArchive.rowText`) against what `src/lib/funds.ts` and
 *   `src/lib/pins.ts` build (`fundRowsOf`, `pinnedRowsOf`, `fundsListHeadOf`, `fundCountText`,
 *   `noMatchText`, `fundRowOf`), for each case in `src/data/funds/fixtures/list/cases.json`; then the
 *   ported text rules (`VadeFundsText`: search folding, percent, count and number text, the no-match
 *   text) against the TypeScript ones, on that file's `text` table, once per separator set.
 *
 * It builds the Swift harness (`modules/vade-native/parity/*.swift`, compiled with the app's readers
 * from where they are) with `swiftc`, runs both sides on each file, and prints one line per file.
 * It exits 1 when the two read different values (naming the file, the fund's code and the first
 * differing field), when Swift accepts a file the TypeScript reader rejects, when Swift's funds
 * builder calls a file the TypeScript reader accepts invalid JSON, when Swift's outcome on a fixture
 * isn't the one `cases.json` records (`market.v4.json` and `funds.trimmed.json` must be `same`), or
 * when the harness fails; and for the list, when a case or a text rule differs (naming the case or
 * the separator set and the first differing field, with both values). A file only Swift declines is
 * allowed in the app, which then reads it in JavaScript, so those are listed and recorded rather
 * than forbidden.
 *
 * Options:
 *   --feed market|funds|list  check one of them (default: all three); market or funds is needed
 *                        when files are named
 *   --swift-bin <path>   use an already built harness instead of building one
 *   --typescript-only    print the TypeScript side's canonical output per file (and per list case
 *                        and separator set) and stop
 *                        (runs anywhere; Swift is needed only for the comparison)
 *   <file>...            check these files instead of the feed's fixtures
 *
 * `.github/workflows/parity.yml` runs this on a macOS runner. On Linux, run it inside a Swift
 * Docker image (see AGENTS.md); that compares against Linux Foundation, so CI on macOS is the gate.
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  compareFundsOutcomes,
  fundsFailureOf,
  swiftFundsOutcome,
  typeScriptFundsOutcome,
  type FundsParityResult,
  type FundsSwiftExpectation,
} from '../src/data/funds/parity.ts';
import {
  compareListLine,
  fundsFileOf,
  listParityView,
  readListCases,
  separatorsLabel,
  textParityView,
} from '../src/lib/funds-list-parity.ts';
import {
  canonicalize,
  compareOutcomes,
  failureOf,
  swiftOutcome,
  typeScriptOutcome,
  type ParityResult,
  type ReaderOutcome,
} from '../src/data/market/parity.ts';

const root = resolve(fileURLToPath(import.meta.url), '../..');
const swiftSources = [
  'modules/vade-native/ios/VadeMarketParser.swift',
  'modules/vade-native/ios/VadeFundsArchive.swift',
  'modules/vade-native/parity/main.swift',
  'modules/vade-native/parity/JSONText.swift',
  'modules/vade-native/parity/Market.swift',
  'modules/vade-native/parity/Funds.swift',
  'modules/vade-native/parity/FundsList.swift',
].map((path) => join(root, path));

type FeedName = 'market' | 'funds';

/** The Funds list cases and the text rule table (`FundsList.swift`, `src/lib/funds-list-parity.ts`). */
const listCasesFile = join(root, 'src/data/funds/fixtures/list/cases.json');

/** One file's comparison, ready to print. */
type Checked = {
  failure: string | null;
  /** What happened, e.g. `same snapshot`. */
  text: string;
  /** Whether only Swift declined the file (allowed, and listed at the end). */
  swiftOnlyDecline: boolean;
  /** Whether `text` already says why the file fails, so the failure isn't repeated after it. */
  explained: boolean;
};

type Feed = {
  name: FeedName;
  /** The committed sample of the live file, which Swift must read the same. */
  sample: string;
  /** Edge cases, each listed in the folder's `cases.json`. */
  parityFolder: string;
  typescript(bytes: Uint8Array): ReaderOutcome;
  check(typescript: ReaderOutcome, swiftLine: string, expected: string | undefined): Checked;
};

/** A reader's reason on one line, cut short: a rejected file's error can quote most of the file. */
function short(reason: string): string {
  const line = reason.replace(/\s+/g, ' ');
  return line.length > 160 ? `${line.slice(0, 157)}...` : line;
}

function describeMarket(result: ParityResult): string {
  switch (result.kind) {
    case 'same':
      return 'same snapshot';
    case 'both-declined':
      return `both decline (${short(result.reason)})`;
    case 'swift-only-decline':
      return 'Swift declines, TypeScript accepts';
    case 'swift-accepts-rejected':
      return `Swift ACCEPTS a file the TypeScript reader rejects (${short(result.reason)})`;
    case 'mismatch':
      return (
        `snapshots DIFFER at ${result.difference.path}\n` +
        `      TypeScript: ${result.difference.typescript}\n` +
        `      Swift:      ${result.difference.swift}`
      );
  }
}

function describeFunds(result: FundsParityResult): string {
  switch (result.kind) {
    case 'same':
      return 'same funds and orders';
    case 'both-refuse':
      return `TypeScript rejects, Swift ${result.swift === 'decline' ? 'declines' : 'reports invalid JSON'} (${short(result.reason)})`;
    case 'swift-only-decline':
      return 'Swift declines, TypeScript accepts';
    case 'swift-invalid-accepted':
      return 'Swift reports INVALID JSON for a file the TypeScript reader accepts';
    case 'swift-accepts-rejected':
      return `Swift WRITES AN ARCHIVE from a file the TypeScript reader rejects (${short(result.reason)})`;
    case 'mismatch':
      return (
        `archive DIFFERS at ${result.where}\n` +
        `      TypeScript: ${result.difference.typescript}\n` +
        `      Swift:      ${result.difference.swift}`
      );
  }
}

const feeds: Record<FeedName, Feed> = {
  market: {
    name: 'market',
    sample: join(root, 'src/data/market/fixtures/market.v4.json'),
    parityFolder: join(root, 'src/data/market/fixtures/parity'),
    typescript: typeScriptOutcome,
    check(typescript, swiftLine, expected) {
      const result = compareOutcomes(typescript, swiftOutcome(swiftLine));
      const failure = failureOf(result, expected as 'same' | 'decline' | undefined);
      const explained = result.kind === 'mismatch' || result.kind === 'swift-accepts-rejected';
      return { failure, text: describeMarket(result), swiftOnlyDecline: result.kind === 'swift-only-decline', explained };
    },
  },
  funds: {
    name: 'funds',
    sample: join(root, 'src/data/funds/fixtures/funds.trimmed.json'),
    parityFolder: join(root, 'src/data/funds/fixtures/parity'),
    typescript: typeScriptFundsOutcome,
    check(typescript, swiftLine, expected) {
      const result = compareFundsOutcomes(typescript, swiftFundsOutcome(swiftLine));
      const failure = fundsFailureOf(result, expected as FundsSwiftExpectation | undefined);
      const explained =
        result.kind === 'mismatch' || result.kind === 'swift-accepts-rejected' || result.kind === 'swift-invalid-accepted';
      return { failure, text: describeFunds(result), swiftOnlyDecline: result.kind === 'swift-only-decline', explained };
    },
  },
};

type Case = { typescript: 'accept' | 'reject'; swift?: string; about: string };

/**
 * What Swift is expected to do with each of a feed's files: `same` for its sample, and `cases.json`'s
 * `swift` for the edge cases. Files given on the command line have no expectation.
 */
function expectations(feed: Feed): Map<string, string> {
  const cases = JSON.parse(readFileSync(join(feed.parityFolder, 'cases.json'), 'utf8')) as Record<string, Case>;
  const expected = new Map<string, string>([[feed.sample, 'same']]);
  for (const [name, entry] of Object.entries(cases)) {
    if (entry.swift !== undefined) expected.set(join(feed.parityFolder, name), entry.swift);
  }
  return expected;
}

function defaultInputs(feed: Feed): string[] {
  const cases = readdirSync(feed.parityFolder)
    .filter((name) => name.endsWith('.json') && name !== 'cases.json')
    .sort()
    .map((name) => join(feed.parityFolder, name));
  return [feed.sample, ...cases];
}

type Options = {
  swiftBin: string | null;
  typescriptOnly: boolean;
  runs: { feed: Feed; files: string[] }[];
  /** Whether to check the Funds list cases and the text rules. */
  list: boolean;
};

function parseArgs(argv: string[]): Options {
  let swiftBin: string | null = null;
  let typescriptOnly = false;
  let only: FeedName | 'list' | null = null;
  const files: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (arg === '--swift-bin' || arg === '--feed') {
      const value = argv[index + 1];
      if (value === undefined) throw new Error(`${arg} needs a value`);
      if (arg === '--swift-bin') {
        swiftBin = resolve(value);
      } else {
        if (value !== 'market' && value !== 'funds' && value !== 'list') {
          throw new Error(`--feed is market, funds or list, got ${value}`);
        }
        only = value;
      }
      index += 1;
    } else if (arg === '--typescript-only') {
      typescriptOnly = true;
    } else if (arg.startsWith('--')) {
      throw new Error(`Unknown option ${arg}`);
    } else {
      files.push(resolve(arg));
    }
  }
  if (files.length > 0) {
    if (only === null || only === 'list') throw new Error('Name the files\' feed with --feed market or --feed funds');
    return { swiftBin, typescriptOnly, runs: [{ feed: feeds[only], files }], list: false };
  }
  if (only === 'list') return { swiftBin, typescriptOnly, runs: [], list: true };
  const chosen = only === null ? [feeds.market, feeds.funds] : [feeds[only]];
  return { swiftBin, typescriptOnly, runs: chosen.map((feed) => ({ feed, files: defaultInputs(feed) })), list: only === null };
}

/** Compiles the harness with the app's readers in place; returns the binary and its folder. */
function buildHarness(): { binary: string; folder: string } {
  const folder = mkdtempSync(join(tmpdir(), 'vade-parity-'));
  const binary = join(folder, 'vade-parity');
  // Swift 5 language mode, as VadeNative.podspec builds the module.
  const args = ['-swift-version', '5', '-O', ...swiftSources, '-o', binary];
  console.log(`Building the Swift harness: swiftc ${args.map((arg) => (arg.startsWith(`${root}/`) ? relative(root, arg) : arg)).join(' ')}`);
  try {
    execFileSync('swiftc', args, { stdio: 'inherit' });
  } catch (error) {
    rmSync(folder, { recursive: true, force: true });
    const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
    throw new Error(
      missing
        ? 'swiftc was not found. CI runs the comparison on macOS (.github/workflows/parity.yml); on Linux, ' +
            'run it in a Swift Docker image (AGENTS.md), or use --typescript-only for the TypeScript side alone.'
        : 'The Swift harness did not compile.',
    );
  }
  return { binary, folder };
}

function label(file: string): string {
  return relative(root, file);
}

/** Compares one feed's files; returns how many failed. */
function checkFeed(binary: string, feed: Feed, files: string[]): number {
  console.log(`\n${feed.name}:`);
  const output = execFileSync(binary, [feed.name, ...files], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const lines = output.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  if (lines.length !== files.length) {
    throw new Error(`The Swift harness printed ${lines.length} lines for ${files.length} ${feed.name} files`);
  }

  const expected = expectations(feed);
  const results = files.map((file, index) => {
    const typescript = feed.typescript(new Uint8Array(readFileSync(file)));
    return { file, ...feed.check(typescript, lines[index]!, expected.get(file)) };
  });
  for (const { file, failure, text, swiftOnlyDecline, explained } of results) {
    let detail = '';
    if (failure !== null && !explained) detail = ` — ${failure}`;
    else if (failure === null && swiftOnlyDecline) detail = ' (allowed: the app falls back to JavaScript)';
    console.log(`${failure !== null ? 'FAIL' : 'ok  '} ${label(file)}: ${text}${detail}`);
  }

  const failures = results.filter(({ failure }) => failure !== null);
  const swiftOnly = results.filter(({ swiftOnlyDecline }) => swiftOnlyDecline);
  console.log(
    `${feed.name}: ${files.length} files: ${files.length - failures.length} pass, ${failures.length} fail.` +
      (swiftOnly.length > 0 ? ` Swift-only declines: ${swiftOnly.map(({ file }) => basename(file)).join(', ')}.` : ''),
  );
  return failures.length;
}

/** The TypeScript side of each list case, then of the text rules per separator set, in the harness's line order. */
function typeScriptListViews(): { label: string; view: unknown }[] {
  const file = readListCases(listCasesFile);
  return [
    ...file.cases.map((listCase) => ({
      label: listCase.name,
      view: listParityView(new Uint8Array(readFileSync(fundsFileOf(listCasesFile, listCase))), listCase),
    })),
    ...file.text.separators.map((separators) => ({
      label: `text rules, ${separatorsLabel(separators)}`,
      view: textParityView(file.text, separators),
    })),
  ];
}

/** Compares the Funds list cases and the text rules; returns how many failed. */
function checkList(binary: string): number {
  console.log(`\nlist (${label(listCasesFile)}):`);
  const views = typeScriptListViews();
  const output = execFileSync(binary, ['funds-list', listCasesFile], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const lines = output.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  if (lines.length !== views.length) {
    throw new Error(
      `The Swift harness printed ${lines.length} lines for ${views.length} list cases and separator sets` +
        (lines.length > 0 && lines[0]!.startsWith('ERROR') ? `: ${lines[0]}` : ''),
    );
  }
  let failures = 0;
  views.forEach(({ label: name, view }, index) => {
    const result = compareListLine(view, lines[index]!);
    if (result.kind === 'same') {
      console.log(`ok   ${name}: same`);
      return;
    }
    failures += 1;
    if (result.kind === 'error') {
      console.log(`FAIL ${name}: ${result.message}`);
    } else {
      console.log(
        `FAIL ${name}: DIFFERS at ${result.where}\n` +
          `      TypeScript: ${result.difference.typescript}\n` +
          `      Swift:      ${result.difference.swift}`,
      );
    }
  });
  console.log(`list: ${views.length} cases and separator sets: ${views.length - failures} pass, ${failures} fail.`);
  return failures;
}

function main(): number {
  const { swiftBin, typescriptOnly, runs, list } = parseArgs(process.argv.slice(2));

  if (typescriptOnly) {
    for (const { feed, files } of runs) {
      for (const file of files) {
        const outcome = feed.typescript(new Uint8Array(readFileSync(file)));
        console.log(`${feed.name}\t${label(file)}\t${outcome.kind === 'accepted' ? outcome.canonical : `DECLINED\t${outcome.reason.replace(/\s+/g, ' ')}`}`);
      }
    }
    if (list) {
      for (const { label: name, view } of typeScriptListViews()) console.log(`list\t${name}\t${canonicalize(view)}`);
    }
    return 0;
  }

  const built = swiftBin === null ? buildHarness() : null;
  try {
    const binary = swiftBin ?? built!.binary;
    let failures = 0;
    for (const { feed, files } of runs) failures += checkFeed(binary, feed, files);
    if (list) failures += checkList(binary);
    return failures > 0 ? 1 : 0;
  } finally {
    if (built) rmSync(built.folder, { recursive: true, force: true });
  }
}

try {
  process.exitCode = main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
