/**
 * The touch read-out both charts share (the board's yield curve and a fund's price history): which
 * drawn point a touch picks, and whether a moving finger is a tap, a horizontal scrub along the
 * chart or a vertical scroll left to the screen.
 *
 * Pure module: no React Native imports, so `node --test` can run it directly.
 */

/** How far (in points) a touch may move before it counts as a drag rather than a tap. */
export const TAP_SLOP = 6;

/**
 * What a touch on a chart is doing: `tap` until the finger moves past {@link TAP_SLOP}; then
 * `scrub` for a mostly horizontal move (the selection follows the finger) or `scroll` for a mostly
 * vertical one (left to the screen's list, so it still scrolls and pulls to refresh).
 */
export type TouchKind = 'tap' | 'scrub' | 'scroll';

/**
 * The kind of a touch still counted as a tap after the finger moved `dx` sideways and `dy` up or
 * down from where it landed. A move exactly as wide as it is tall counts as a scrub.
 */
export function touchKindAfterMove(dx: number, dy: number, slop: number = TAP_SLOP): TouchKind {
  const across = Math.abs(dx);
  const down = Math.abs(dy);
  if (Math.max(across, down) <= slop) return 'tap';
  return across >= down ? 'scrub' : 'scroll';
}

/**
 * The drawn point closest to a touch at `x` (in the same coordinates as the points). A touch left
 * or right of every point gets the first or last one. On a tie (two points equally close, or
 * several at the same x) the first in `points`' order wins, so the result is stable. `null` with no
 * points. Only drawn points can be picked, so a value the chart leaves out (a missing price) never is.
 */
export function nearestPointAt<P extends { x: number }>(chart: { points: readonly P[] }, x: number): P | null {
  let nearest: P | null = null;
  let nearestDistance = Infinity;
  for (const point of chart.points) {
    const distance = Math.abs(point.x - x);
    // Strictly closer only: an equally close later point never replaces an earlier one.
    if (distance < nearestDistance) {
      nearest = point;
      nearestDistance = distance;
    }
  }
  return nearest;
}

/** Which way a VoiceOver swipe on an adjustable chart steps: up is `next`, down is `previous`. */
export type StepDirection = 'next' | 'previous';

/**
 * The key of the drawn point one step from the selected one, for VoiceOver's increment (`next`)
 * and decrement (`previous`) on a chart. `keys` are the drawn points' keys in x order, so a
 * value the chart leaves out (a missing price) is never stepped onto.
 *
 * With nothing selected, or a selected key no longer among `keys` (a refresh dropped it), `next`
 * gives the first point and `previous` the last. Past either end it stays on that end point.
 * `null` with no points.
 */
export function steppedKey(keys: readonly string[], selectedKey: string | null, direction: StepDirection): string | null {
  if (keys.length === 0) return null;
  const index = selectedKey === null ? -1 : keys.indexOf(selectedKey);
  if (index === -1) return direction === 'next' ? keys[0] : keys[keys.length - 1];
  const stepped = direction === 'next' ? Math.min(index + 1, keys.length - 1) : Math.max(index - 1, 0);
  return keys[stepped];
}

/**
 * The selected key after VoiceOver performs the accessibility action `actionName` on a chart whose
 * drawn points have `keys` (in x order): `increment` steps to the next point and `decrement` to the
 * previous one (see {@link steppedKey}). Any other action leaves the selection as it is.
 */
export function keyAfterAction(actionName: string, keys: readonly string[], selectedKey: string | null): string | null {
  if (actionName === 'increment') return steppedKey(keys, selectedKey, 'next') ?? selectedKey;
  if (actionName === 'decrement') return steppedKey(keys, selectedKey, 'previous') ?? selectedKey;
  return selectedKey;
}
