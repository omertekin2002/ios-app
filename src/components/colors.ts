/** iOS system green and red; readable on both light and dark backgrounds. */
export const POSITIVE = '#34C759';
export const NEGATIVE = '#FF3B30';

/** Colour for a published change: green up, red down, the text colour for zero or missing. */
export function changeColor<Neutral>(value: number | null, neutral: Neutral): Neutral | string {
  if (value === null || value === 0) return neutral;
  return value > 0 ? POSITIVE : NEGATIVE;
}

/** iOS system orange, for data that should have been refreshed by now. */
export const DELAYED = '#FF9500';

/** Dot colour for the freshness banner: green fresh, orange stale, the text colour when closed. */
export function toneColor<Neutral>(tone: 'fresh' | 'stale' | 'closed', neutral: Neutral): Neutral | string {
  if (tone === 'fresh') return POSITIVE;
  if (tone === 'stale') return DELAYED;
  return neutral;
}
