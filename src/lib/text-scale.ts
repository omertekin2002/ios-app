/**
 * How the screens follow the iPhone's text size (Dynamic Type): the few layout decisions that
 * depend on React Native's `fontScale` (`useWindowDimensions().fontScale`, 1 at the default size).
 *
 * Text itself grows on its own; these rules keep the layouts around it readable: rows stack their
 * value under their label at the accessibility sizes, the charts' read-out line reserves room for
 * its text as it wraps, and the charts' SVG labels (which React Native never scales) grow with the
 * text up to a cap, with padding that fits them. At the default size every value matches the layout
 * the app had before it followed the text size.
 *
 * Pure module: no React Native imports, so `node --test` can run it directly.
 */

/**
 * iOS `fontScale` at the smallest accessibility size (AX1 is about 1.65; the largest standard size,
 * XXXL, about 1.35). From here up, rows put their value under their label.
 */
export const ACCESSIBILITY_FONT_SCALE = 1.6;

/** The chart labels' size at the default text size, in points. */
export const BASE_CHART_LABEL_SIZE = 11;
/** Chart labels stop growing at this `fontScale`, so the plot keeps most of the chart's fixed height. */
export const MAX_CHART_LABEL_SCALE = 1.6;
/** Rough width of one chart label character, as a share of the label size. */
export const LABEL_CHAR_WIDTH_RATIO = 0.62;

/**
 * The most a chip in a sideways-scrolling row (the fund type filter) grows: twice its size, still
 * readable, while a whole chip stays on screen.
 */
export const MAX_SCROLLING_CHIP_SCALE = 2;
/**
 * The most the detail screens' header star grows: iOS doesn't grow the navigation bar, so a larger
 * star would be cut off by it.
 */
export const MAX_HEADER_ICON_SCALE = 1.35;

/** The read-out line's font size and its height at the default size (one line). */
export const READOUT_FONT_SIZE = 13;
export const BASE_READOUT_HEIGHT = 20;
/** Line height of the read-out text, as a share of its scaled font size. */
const READOUT_LINE_HEIGHT_RATIO = 1.3;

/** A usable `fontScale`: anything missing, non-finite or not positive reads as the default, 1. */
export function fontScaleOf(fontScale: number | null | undefined): number {
  return typeof fontScale === 'number' && Number.isFinite(fontScale) && fontScale > 0 ? fontScale : 1;
}

/** Whether the text size is one of the accessibility sizes (AX1 to AX5). */
export function isAccessibilitySize(fontScale: number): boolean {
  return fontScaleOf(fontScale) >= ACCESSIBILITY_FONT_SCALE;
}

/** What the chart labels look like at a text size: their size, spacing and padding. */
export type ChartLabels = {
  /** SVG font size, in points: 11 at the default size, growing with the text up to the cap. */
  size: number;
  /** Two y labels' centres are kept at least this far apart, so their text can't overlap. */
  gap: number;
  /** Room under the plot for the x labels. */
  bottomPadding: number;
  /** Rough width of one label character, to leave room on the left for the widest y label. */
  charWidth: number;
};

/** The chart labels at a text size; they never shrink below 11 pt, even at the smaller text sizes. */
export function chartLabelsOf(fontScale: number): ChartLabels {
  const scale = Math.min(Math.max(fontScaleOf(fontScale), 1), MAX_CHART_LABEL_SCALE);
  const size = Math.round(BASE_CHART_LABEL_SIZE * scale);
  return {
    size,
    // 14 and 24 at 11 pt, the values the charts used before they followed the text size.
    gap: size + 3,
    bottomPadding: size + 13,
    charWidth: size * LABEL_CHAR_WIDTH_RATIO,
  };
}

/**
 * Room on the chart's left for a y label of `chars` characters: the label, 14 points of margin,
 * and never less than `minimum`.
 */
export function chartLeftPadding(chars: number, labels: ChartLabels, minimum: number): number {
  return Math.max(minimum, Math.ceil(Math.max(0, chars) * labels.charWidth) + 14);
}

/**
 * Rough text widths, in ems (shares of the font size), of the app's semibold and regular system
 * text: digits and capitals are wide, other characters narrower, and a space narrower still. Checked
 * against the iOS simulator at the largest text size.
 */
const WIDE_CHAR_EMS = 0.68;
const NARROW_CHAR_EMS = 0.52;
const SPACE_EMS = 0.28;
/** Text is laid out in this share of the line, so an estimate a little short still fits. */
const LINE_FILL = 0.9;

/** Rough width of `word` (no spaces) in ems. */
export function wordEms(word: string): number {
  let ems = 0;
  for (let i = 0; i < word.length; i++) {
    const c = word.charCodeAt(i);
    // The second half of a surrogate pair: its character was counted with the first half.
    if (c >= 0xdc00 && c <= 0xdfff && i > 0) {
      const previous = word.charCodeAt(i - 1);
      if (previous >= 0xd800 && previous <= 0xdbff) continue;
    }
    // ASCII digits and capitals are the wide ones (no regular expression per character).
    ems += (c >= 48 && c <= 57) || (c >= 65 && c <= 90) ? WIDE_CHAR_EMS : NARROW_CHAR_EMS;
  }
  return ems;
}

function wordsOf(text: string): string[] {
  return text.split(/\s+/).filter((part) => part !== '');
}

/** How many lines `text` takes when wrapped by words in lines `lineEms` ems wide. */
export function wrappedLineCount(text: string, lineEms: number): number {
  const limit = lineEms > 0 ? lineEms : NARROW_CHAR_EMS;
  let lines = 0;
  let used = 0;
  for (const word of wordsOf(text)) {
    const ems = wordEms(word);
    if (used > 0 && used + SPACE_EMS + ems <= limit) {
      used += SPACE_EMS + ems;
      continue;
    }
    // A new line; a word longer than a whole line breaks across several.
    const spanned = Math.max(1, Math.ceil(ems / limit));
    lines += spanned;
    used = ems - (spanned - 1) * limit;
  }
  return Math.max(1, lines);
}

/**
 * How many lines the read-out line reserves so every text it can show (the hint and each point's
 * read-out) fits in `width` points: as many as the longest of them needs once wrapped (one at the
 * default size). Reserving them up front keeps the chart from moving when a point is selected.
 * Before the width is measured, one below the accessibility sizes and two from there.
 */
export function readoutLinesOf(texts: readonly string[], width: number, fontScale: number): number {
  const scale = fontScaleOf(fontScale);
  if (!(width > 0)) return scale < ACCESSIBILITY_FONT_SCALE ? 1 : 2;
  const lineEms = (width * LINE_FILL) / (READOUT_FONT_SIZE * scale);
  // No text is wider than its length in wide characters (a space between words is narrower still),
  // so when the longest would fit one line that way, every text does: the usual case, decided
  // without measuring a word. The same result as the full count below, only sooner.
  let longest = 0;
  for (const text of texts) if (text.length > longest) longest = text.length;
  if (longest * WIDE_CHAR_EMS <= lineEms) return 1;
  let lines = 1;
  for (const text of texts) lines = Math.max(lines, wrappedLineCount(text, lineEms));
  return lines;
}

/** The read-out line's minimum height for `lines` lines: 20 points at the default size. */
export function readoutMinHeight(fontScale: number, lines: number): number {
  const lineHeight = READOUT_FONT_SIZE * fontScaleOf(fontScale) * READOUT_LINE_HEIGHT_RATIO;
  return Math.max(BASE_READOUT_HEIGHT, Math.ceil(lineHeight * Math.max(1, lines)));
}

/**
 * The text scale at which `text`, drawn at `fontSize`, keeps every word whole in a line `width`
 * points wide: `fontScale` itself when its longest word already fits, otherwise the largest scale
 * at which it does, so a long number or date wraps between words instead of breaking in the
 * middle. Never below 1: at the default size the text is drawn as it always was.
 */
export function wholeWordScale(text: string, fontSize: number, fontScale: number, width: number): number {
  const scale = fontScaleOf(fontScale);
  const widest = Math.max(0, ...wordsOf(text).map(wordEms));
  if (widest === 0 || !(fontSize > 0) || !(width > 0)) return scale;
  const fitting = (width * LINE_FILL) / (widest * fontSize);
  return Math.max(1, Math.min(scale, fitting));
}

/**
 * The `maxFontSizeMultiplier` that keeps `text`'s longest word whole (see {@link wholeWordScale}),
 * or `undefined` when no cap is needed: always at or below the default size, so the default
 * rendering never changes, and whenever the word already fits.
 */
export function wholeWordCapOf(
  text: string,
  fontSize: number,
  fontScale: number,
  width: number,
): number | undefined {
  const scale = wholeWordScale(text, fontSize, fontScale, width);
  return scale < fontScaleOf(fontScale) ? scale : undefined;
}

/** A fixed-size control (e.g. the search field's clear button) grown with the text, never shrunk. */
export function scaledSize(base: number, fontScale: number): number {
  return Math.round(base * Math.max(1, fontScaleOf(fontScale)));
}
