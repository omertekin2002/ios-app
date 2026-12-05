/**
 * Scale maths the app's charts share (the board's yield curve and a fund's price history): padding,
 * a padded y range rounded to grid steps, rounding of screen positions and keeping two axis labels
 * apart.
 *
 * Pure module: no React Native imports, so `node --test` can run it directly.
 */

export type Padding = { top: number; right: number; bottom: number; left: number };

/** A grid value and its screen position. */
export type Tick = { value: number; position: number };

/** The plotting area inside the padding. */
export type PlotArea = { left: number; top: number; width: number; height: number };

/** A y range rounded out to multiples of `step`. */
export type YDomain = { min: number; max: number; step: number };

/** Extra room above and below the data, as a share of its span. */
export const Y_HEADROOM = 0.1;
/** Roughly how many grid steps to aim for; the actual count is between this and this + 2. */
export const TARGET_Y_STEPS = 4;
/** Two y labels closer than this (in screen units) are pushed apart so the text can't overlap. */
export const MIN_LABEL_GAP = 14;

export function paddingOf(padding: number | Padding): Padding {
  return typeof padding === 'number'
    ? { top: padding, right: padding, bottom: padding, left: padding }
    : padding;
}

/** The plotting area of a `width` × `height` box inside `padding` (never negative). */
export function plotAreaOf(width: number, height: number, padding: number | Padding): PlotArea {
  const pad = paddingOf(padding);
  return {
    left: pad.left,
    top: pad.top,
    width: Math.max(0, width - pad.left - pad.right),
    height: Math.max(0, height - pad.top - pad.bottom),
  };
}

/** The smallest of 1, 2, 5 or 10 × a power of ten that is at least `rough`. */
export function niceStep(rough: number): number {
  if (!(rough > 0) || !Number.isFinite(rough)) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const normalized = rough / magnitude;
  const factor = [1, 2, 5, 10].find((candidate) => candidate >= normalized - 1e-9) ?? 10;
  return factor * magnitude;
}

/** Removes floating-point noise from a multiple of `step` (0.30000000000000004 → 0.3). */
export function roundToStep(value: number, step: number): number {
  const decimals = Math.max(0, -Math.floor(Math.log10(step)));
  const rounded = Number((Math.round(value / step) * step).toFixed(decimals));
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * The y range drawn for data from `min` to `max`: at least `minSpan` wide (a flatter series is
 * drawn in the middle of a `minSpan` range, so noise doesn't fill the chart), with
 * {@link Y_HEADROOM} above and below, rounded out to a {@link niceStep}.
 */
export function yDomainOf(min: number, max: number, minSpan: number): YDomain {
  let low = min;
  let high = max;
  if (high - low < minSpan) {
    const middle = (low + high) / 2;
    low = middle - minSpan / 2;
    high = middle + minSpan / 2;
  }
  const headroom = (high - low) * Y_HEADROOM;
  low -= headroom;
  high += headroom;
  const step = niceStep((high - low) / TARGET_Y_STEPS);
  return {
    min: roundToStep(Math.floor(low / step) * step, step),
    max: roundToStep(Math.ceil(high / step) * step, step),
    step,
  };
}

/** Rounds a screen position to 2 decimals, without a `-0`. */
export function round2(value: number): number {
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/** Maps a value in `domain` to its screen y in `plot` (higher values further up). */
export function yScale(domain: YDomain, plot: PlotArea): (value: number) => number {
  return (value) => round2(plot.top + ((domain.max - value) / (domain.max - domain.min)) * plot.height);
}

/** One {@link Tick} per grid step across `domain`, from the bottom up. */
export function yTicksOf(domain: YDomain, yOf: (value: number) => number): Tick[] {
  const ticks: Tick[] = [];
  const count = Math.round((domain.max - domain.min) / domain.step);
  for (let i = 0; i <= count; i++) {
    const value = roundToStep(domain.min + i * domain.step, domain.step);
    ticks.push({ value, position: yOf(value) });
  }
  return ticks;
}

/**
 * Spreads two label centres to at least `gap` apart ({@link MIN_LABEL_GAP} for the default 11 pt
 * labels; larger labels need more), kept inside `[top, bottom]`.
 */
export function separate(
  upper: number,
  lower: number,
  top: number,
  bottom: number,
  gap: number = MIN_LABEL_GAP,
): [number, number] {
  if (lower - upper >= gap) return [upper, lower];
  const middle = (upper + lower) / 2;
  let newUpper = middle - gap / 2;
  let newLower = middle + gap / 2;
  if (newUpper < top) {
    newUpper = top;
    newLower = top + gap;
  } else if (newLower > bottom) {
    newLower = bottom;
    newUpper = bottom - gap;
  }
  return [newUpper, newLower];
}
