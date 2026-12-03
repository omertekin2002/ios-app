/** iOS system green and red; readable on both light and dark backgrounds. */
export const POSITIVE = '#34C759';
export const NEGATIVE = '#FF3B30';

/** Colour for a published change: green up, red down, the text colour for zero or missing. */
export function changeColor<Neutral>(value: number | null, neutral: Neutral): Neutral | string {
  if (value === null || value === 0) return neutral;
  return value > 0 ? POSITIVE : NEGATIVE;
}
