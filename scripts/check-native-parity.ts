/**
 * `npm run check:parity`: checks that the iOS app's Swift market parser
 * (`modules/vade-native/ios/VadeMarketParser.swift`) and the app's TypeScript reader
 * (`parseMarketSnapshot` in `src/data/market/schema.ts`) agree on every fixture: the committed
 * `market.v4.json` and the edge cases in `src/data/market/fixtures/parity/`.
 *
 * It builds the Swift harness (`modules/vade-native/parity/main.swift`, compiled with the parser
 * from where it is) with `swiftc`, runs both readers on each file, and prints one line per file.
 * It exits 1 when the readers return different snapshots (naming the first differing field), when
 * Swift accepts a file the TypeScript reader rejects, or when the harness fails. A file only Swift
 * declines is listed but allowed: the app then reads it in JavaScript.
 *
 * Options:
 *   --swift-bin <path>   use an already built harness instead of building one
 *   --typescript-only    print the TypeScript reader's canonical output per file and stop
 *                        (runs anywhere; Swift is needed only for the comparison)
 *   <file>...            check these files instead of the fixtures
 *
 * Swift isn't installed on the agents' Linux machine; `.github/workflows/parity.yml` runs this on
 * a macOS runner.
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { compareOutcomes, isFailure, swiftOutcome, typeScriptOutcome, type ParityResult } from '../src/data/market/parity.ts';

const root = resolve(fileURLToPath(import.meta.url), '../..');
const fixtures = join(root, 'src/data/market/fixtures');
const parserSource = join(root, 'modules/vade-native/ios/VadeMarketParser.swift');
const harnessSource = join(root, 'modules/vade-native/parity/main.swift');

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
        ? 'swiftc was not found. The comparison runs on macOS (CI: .github/workflows/parity.yml); ' +
            'use --typescript-only to print the TypeScript side alone.'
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
      return 'Swift declines, TypeScript accepts (allowed: the app falls back to JavaScript)';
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

    const results = files.map((file, index) => ({ file, result: compareOutcomes(typescript[index]!, swiftOutcome(lines[index]!)) }));
    for (const { file, result } of results) {
      console.log(`${isFailure(result) ? 'FAIL' : 'ok  '} ${label(file)}: ${describe(result)}`);
    }

    const failures = results.filter(({ result }) => isFailure(result));
    const swiftOnly = results.filter(({ result }) => result.kind === 'swift-only-decline');
    console.log(
      `\n${files.length} files: ${files.length - failures.length} agree, ${failures.length} differ.` +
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
