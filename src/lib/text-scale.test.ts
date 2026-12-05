import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  ACCESSIBILITY_FONT_SCALE,
  BASE_READOUT_HEIGHT,
  chartLabelsOf,
  chartLeftPadding,
  fontScaleOf,
  isAccessibilitySize,
  readoutLinesOf,
  readoutMinHeight,
  scaledSize,
  wholeWordCapOf,
  wholeWordScale,
  wordEms,
  wrappedLineCount,
} from './text-scale.ts';

/** iOS `fontScale` at some text sizes: Large (the default), XXXL, AX1 and AX5. */
const DEFAULT = 1;
const XXXL = 1.35;
const AX1 = 1.65;
const AX5 = 3.12;

/** An iPhone 16's width (393) less the screens' 20-point margins on both sides. */
const WIDTH = 353;

test('reads a missing or unusable fontScale as the default size', () => {
  assert.equal(fontScaleOf(undefined), 1);
  assert.equal(fontScaleOf(null), 1);
  assert.equal(fontScaleOf(Number.NaN), 1);
  assert.equal(fontScaleOf(Number.POSITIVE_INFINITY), 1);
  assert.equal(fontScaleOf(0), 1);
  assert.equal(fontScaleOf(-2), 1);
  assert.equal(fontScaleOf(AX5), AX5);
});

test('stacks rows only at the accessibility sizes', () => {
  assert.equal(isAccessibilitySize(DEFAULT), false);
  assert.equal(isAccessibilitySize(0.82), false);
  assert.equal(isAccessibilitySize(XXXL), false);
  assert.equal(isAccessibilitySize(ACCESSIBILITY_FONT_SCALE - 0.01), false);
  assert.equal(isAccessibilitySize(ACCESSIBILITY_FONT_SCALE), true);
  assert.equal(isAccessibilitySize(AX1), true);
  assert.equal(isAccessibilitySize(AX5), true);
  assert.equal(isAccessibilitySize(Number.NaN), false);
});

test('chart labels keep the earlier layout at the default size', () => {
  assert.deepEqual(chartLabelsOf(DEFAULT), { size: 11, gap: 14, bottomPadding: 24, charWidth: 11 * 0.62 });
});

test('chart labels never shrink below the default size', () => {
  assert.deepEqual(chartLabelsOf(0.82), chartLabelsOf(DEFAULT));
});

test('chart labels grow with the text size, up to a cap', () => {
  const xxxl = chartLabelsOf(XXXL);
  assert.equal(xxxl.size, 15);
  assert.equal(xxxl.gap, 18);
  assert.equal(xxxl.bottomPadding, 28);
  const ax1 = chartLabelsOf(AX1);
  assert.equal(ax1.size, 18);
  // Capped: AX5 draws them no bigger than AX1, so the fixed-height plot stays usable.
  assert.deepEqual(chartLabelsOf(AX5), ax1);
  assert.deepEqual(chartLabelsOf(100), ax1);
});

test('the gap and bottom padding always fit the label size', () => {
  for (const scale of [DEFAULT, 1.12, XXXL, AX1, AX5]) {
    const labels = chartLabelsOf(scale);
    assert.ok(labels.gap > labels.size, `gap at ${scale}`);
    assert.ok(labels.bottomPadding > labels.size + 6, `bottom padding at ${scale}`);
  }
});

test('left padding fits the widest y label, never below the minimum', () => {
  const base = chartLabelsOf(DEFAULT);
  // "35.44%" at the default size: the yield curve's earlier 56.
  assert.equal(chartLeftPadding(6, base, 56), 56);
  // "6,875.00" at the default size: as the price curve computed it before.
  assert.equal(chartLeftPadding(8, base, 56), Math.max(56, Math.ceil(8 * 11 * 0.62) + 14));
  assert.equal(chartLeftPadding(0, base, 40), 40);
  const large = chartLabelsOf(AX5);
  assert.equal(chartLeftPadding(8, large, 40), Math.ceil(8 * 18 * 0.62) + 14);
  assert.ok(chartLeftPadding(6, large, 56) > 56);
});

test('estimates a word\'s width with wide digits and capitals', () => {
  assert.equal(wordEms(''), 0);
  assert.ok(wordEms('2026') > wordEms('days'));
  assert.ok(Math.abs(wordEms('Ab') - (0.68 + 0.52)) < 1e-9);
});

test('wraps text by words', () => {
  assert.equal(wrappedLineCount('', 10), 1);
  assert.equal(wrappedLineCount('short', 10), 1);
  // "one two three": 11 narrow characters and two spaces, about 6.3 ems.
  assert.equal(wrappedLineCount('one two three', 6.4), 1);
  assert.equal(wrappedLineCount('one two three', 6), 2);
  assert.equal(wrappedLineCount('one two three', 2.7), 3);
  // A word longer than a line breaks across lines: 10 digits are 6.8 ems.
  assert.equal(wrappedLineCount('0123456789', 3), 3);
  assert.equal(wrappedLineCount('0123456789 ab', 3), 3);
  assert.equal(wrappedLineCount('0123456789 abcd', 3), 4);
  assert.equal(wrappedLineCount('anything', 0), 8);
});

test('the read-out line keeps one line, 20 points high, below the accessibility sizes', () => {
  const texts = ['Tap the curve to read a contract', 'USDTRYZ2026 · 35.44% · 30 days'];
  assert.equal(readoutLinesOf(texts, WIDTH, DEFAULT), 1);
  assert.equal(readoutLinesOf(texts, WIDTH, XXXL), 1);
  assert.equal(readoutLinesOf(texts, 0, XXXL), 1);
  assert.equal(readoutMinHeight(DEFAULT, 1), BASE_READOUT_HEIGHT);
  assert.equal(readoutMinHeight(0.82, 1), BASE_READOUT_HEIGHT);
});

test('the read-out line reserves room for its longest text at the accessibility sizes', () => {
  const texts = ['Tap the curve to read a contract', 'USDTRYZ2026 · 35.44% · 30 days'];
  // Two lines before the chart is measured.
  assert.equal(readoutLinesOf(texts, 0, AX5), 2);
  const ax1 = readoutLinesOf(texts, WIDTH, AX1);
  const ax5 = readoutLinesOf(texts, WIDTH, AX5);
  assert.ok(ax1 >= 2, `AX1 lines ${ax1}`);
  assert.ok(ax5 >= ax1, `AX5 lines ${ax5}`);
  // At AX5, as the simulator wraps it: "USDTRYZ2026 ·" / "35.44% · 30" / "days".
  assert.equal(ax5, 3);
  // A fund's read-out and hint take two lines there.
  assert.equal(readoutLinesOf(['Tap the chart to read a price', '4 Dec 2026 · 2,012654'], WIDTH, AX5), 2);
  // Each reserved line is as tall as the scaled text.
  assert.equal(readoutMinHeight(AX5, 3), Math.ceil(13 * AX5 * 1.3 * 3));
  assert.ok(readoutMinHeight(AX5, 3) > readoutMinHeight(AX5, 1));
  // A short text set reserves a single line even at AX5.
  assert.equal(readoutLinesOf(['Hi'], WIDTH, AX5), 1);
});

test('grows a fixed-size control with the text, never shrinking it', () => {
  assert.equal(scaledSize(18, DEFAULT), 18);
  assert.equal(scaledSize(18, 0.82), 18);
  assert.equal(scaledSize(18, AX5), Math.round(18 * AX5));
  assert.equal(scaledSize(18, Number.NaN), 18);
});

test('a value grows only as far as its longest word still fits a line', () => {
  // A maturity date fits whole at the default size and at XXXL; at AX5 it is capped just below.
  assert.equal(wholeWordScale('2026-12-31', 17, DEFAULT, WIDTH), DEFAULT);
  assert.equal(wholeWordScale('2026-12-31', 17, XXXL, WIDTH), XXXL);
  const date = wholeWordScale('2026-12-31', 17, AX5, WIDTH);
  assert.ok(date < AX5 && date > 2.5, `date scale ${date}`);
  // Words that each fit keep the full size, however long the whole value is.
  assert.equal(wholeWordScale('Borsa Istanbul via settlement', 17, AX5, WIDTH), AX5);
  // The longest word decides: a fund size's digits, not its currency.
  const size = wholeWordScale('1.097.694.261,28 TRY', 17, AX5, WIDTH);
  assert.ok(size < date && size > 1, `size scale ${size}`);
  // Never below the default size, however long the word or narrow the line.
  assert.equal(wholeWordScale('0'.repeat(200), 17, AX5, WIDTH), 1);
  // Nothing to measure: the text size as it is.
  assert.equal(wholeWordScale('', 17, AX5, WIDTH), AX5);
  assert.equal(wholeWordScale('2026-12-31', 17, AX5, 0), AX5);
});

test('below the accessibility sizes a long read-out on a narrow phone still reserves its second line', () => {
  const long = ['Tap the curve to read a contract', 'USDTRYZ2026 · 43.1250 · 365 days'];
  // An iPhone SE (375) less the margins, at XXXL: the read-out wraps, so the line reserves two.
  assert.equal(readoutLinesOf(long, 335, XXXL), 2);
  // At the default size it fits one line, 20 points high, as before.
  assert.equal(readoutLinesOf(long, 335, DEFAULT), 1);
  assert.equal(readoutMinHeight(DEFAULT, readoutLinesOf(long, 335, DEFAULT)), BASE_READOUT_HEIGHT);
});

test('a whole-word cap is set only when a word would otherwise break', () => {
  // Never at or below the default size, so the default rendering is unchanged.
  assert.equal(wholeWordCapOf('2026-12-31', 17, DEFAULT, WIDTH), undefined);
  assert.equal(wholeWordCapOf('0'.repeat(200), 17, DEFAULT, WIDTH), undefined);
  assert.equal(wholeWordCapOf('0'.repeat(200), 17, 0.82, WIDTH), undefined);
  // Not when the longest word already fits.
  assert.equal(wholeWordCapOf('27 days', 17, AX5, WIDTH), undefined);
  // A long date at AX5 gets the scale at which it fits.
  assert.equal(wholeWordCapOf('2026-12-31', 17, AX5, WIDTH), wholeWordScale('2026-12-31', 17, AX5, WIDTH));
  assert.ok((wholeWordCapOf('2026-12-31', 17, AX5, WIDTH) as number) < AX5);
});
