/**
 * `npm run check:parity`: checks that the iOS app's Swift market parser
 * (`modules/vade-native/ios/VadeMarketParser.swift`) and the app's TypeScript reader
 * (`parseMarketSnapshot` in `src/data/market/schema.ts`) agree on every fixture: the committed
 * `market.v4.json` and the edge cases in `src/data/market/fixtures/parity/`.
 *
 * It builds the Swift harness (`modules/vade-native/parity/main.swift`, compiled with the parser
 * from where it is) with `swiftc`, runs both readers on each file, and prints one line per file.
 * It exits 1 when the readers return different snapshots (naming the first differing field), when
 * Swift accepts a file the TypeScript reader rejects, when Swift's outcome on a fixture isn't the one
 * `cases.json` records (`same` or `decline`; `market.v4.json` must be `same`), or when the harness
 * fails. A file only Swift declines is allowed in the app, which then reads it in JavaScript, so
 * those are listed and recorded rather than forbidden.
 *
 * Options:
 *   --swift-bin <path>   use an already built harness instead of building one
 *   --typescript-only    print the TypeScript reader's canonical output per file and stop
 *                        (runs anywhere; Swift is needed only for the comparison)
 *   <file>...            check these files instead of the fixtures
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
  compareOutcomes,
  failureOf,
  swiftOutcome,
  typeScriptOutcome,
  type ParityResult,
  type SwiftExpectation,
} from '../src/data/market/parity.ts';

const root = resolve(fileURLToPath(import.meta.url), '../..');
const fixtures = join(root, 'src/data/market/fixtures');
const parserSource = join(root, 'modules/vade-native/ios/VadeMarketParser.swift');
const harnessSource = join(root, 'modules/vade-native/parity/main.swift');

type Case = { typescript: 'accept' | 'reject'; swift?: SwiftExpectation; about: string };

/**
 * What Swift is expected to do with each file: `same` for `market.v4.json`, and `cases.json`'s
 * `swift` for the edge cases. Files given on the command line have no expectation.
 */
function expectations(): Map<string, SwiftExpectation> {
  const parityFolder = join(fixtures, 'parity');
  const cases = JSON.parse(readFileSync(join(parityFolder, 'cases.json'), 'utf8')) as Record<string, Case>;
  const expected = new Map<string, SwiftExpectation>([[join(fixtures, 'market.v4.json'), 'same']]);
  for (const [name, entry] of Object.entries(cases)) {
    if (entry.swift !== undefined) expected.set(join(parityFolder, name), entry.swift);
  }
  return expected;
}

function defaultInputs(): string[] {
  const parityFolder = join(fixtures, 'parity');
  const cases = readdirSync(parityFolder)
    .filter((name) => name.endsWith('.json') && name !== 'cases.json')
    .sort()
    .map((name) => join(parityFolder, name));
  return [join(fixtures, 'market.v4.json'), ...cases];
}

function parseArgs(argv: string[]): { swiftBin: string | null; typescriptOnly: boolean; files: string[] } {
  let swiftBin: string | null = null;
  let typescriptOnly = false;
  const files: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (arg === '--swift-bin') {
      const value = argv[index + 1];
      if (value === undefined) throw new Error('--swift-bin needs a path');
      swiftBin = resolve(value);
      index += 1;
    } else if (arg === '--typescript-only') {
      typescriptOnly = true;
    } else if (arg.startsWith('--')) {
      throw new Error(`Unknown option ${arg}`);
    } else {
      files.push(resolve(arg));
    }
  }
  return { swiftBin, typescriptOnly, files: files.length > 0 ? files : defaultInputs() };
}

/** Compiles the harness with the parser source in place; returns the binary and its folder. */
function buildHarness(): { binary: string; folder: string } {
  const folder = mkdtempSync(join(tmpdir(), 'vade-parity-'));
  const binary = join(folder, 'vade-market-parity');
  // Swift 5 language mode, as VadeNative.podspec builds the module.
  const args = ['-swift-version', '5', '-O', parserSource, harnessSource, '-o', binary];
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

/** A reader's reason, cut short: a rejected file's error can quote most of the file. */
function short(reason: string): string {
  return reason.length > 160 ? `${reason.slice(0, 157)}...` : reason;
}

function describe(result: ParityResult): string {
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

function main(): number {
  const { swiftBin, typescriptOnly, files } = parseArgs(process.argv.slice(2));
  const typescript = files.map((file) => typeScriptOutcome(new Uint8Array(readFileSync(file))));

  if (typescriptOnly) {
    files.forEach((file, index) => {
      const outcome = typescript[index]!;
      console.log(`${label(file)}\t${outcome.kind === 'accepted' ? outcome.canonical : `DECLINED\t${outcome.reason}`}`);
    });
    return 0;
  }

  const built = swiftBin === null ? buildHarness() : null;
  try {
    const binary = swiftBin ?? built!.binary;
    const output = execFileSync(binary, files, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    const lines = output.split('\n');
    if (lines[lines.length - 1] === '') lines.pop();
    if (lines.length !== files.length) {
      throw new Error(`The Swift harness printed ${lines.length} lines for ${files.length} files`);
    }

    const expected = expectations();
    const results = files.map((file, index) => {
      const result = compareOutcomes(typescript[index]!, swiftOutcome(lines[index]!));
      return { file, result, failure: failureOf(result, expected.get(file)) };
    });
    for (const { file, result, failure } of results) {
      let detail = '';
      if (failure !== null && result.kind !== 'mismatch' && result.kind !== 'swift-accepts-rejected') detail = ` — ${failure}`;
      else if (failure === null && result.kind === 'swift-only-decline') detail = ' (allowed: the app falls back to JavaScript)';
      console.log(`${failure !== null ? 'FAIL' : 'ok  '} ${label(file)}: ${describe(result)}${detail}`);
    }

    const failures = results.filter(({ failure }) => failure !== null);
    const swiftOnly = results.filter(({ result }) => result.kind === 'swift-only-decline');
    console.log(
      `\n${files.length} files: ${files.length - failures.length} pass, ${failures.length} fail.` +
        (swiftOnly.length > 0 ? ` Swift-only declines: ${swiftOnly.map(({ file }) => basename(file)).join(', ')}.` : ''),
    );
    return failures.length > 0 ? 1 : 0;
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
