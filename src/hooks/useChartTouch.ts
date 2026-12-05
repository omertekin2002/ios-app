import { useRef } from 'react';
import type { GestureResponderEvent, ViewProps } from 'react-native';

import { touchKindAfterMove, type TouchKind } from '../lib/chart-touch.ts';

/** What a chart remembers about the touch in progress. */
type Touch = {
  /** The chart's left edge in page coordinates, so every move maps to the chart's own x. */
  originPageX: number;
  startPageX: number;
  startPageY: number;
  kind: TouchKind;
};

export type ChartTouchOptions = {
  /** The key of the drawn point nearest a touch at `x` (the chart's own coordinates), or `null`. */
  keyAt: (x: number) => string | null;
  /** The selected point's key, or `null` with nothing selected. */
  selectedKey: string | null;
  /** Selects a point by its key, or clears the selection with `null`. */
  onSelect: (key: string | null) => void;
};

export type ChartTouchHandlers = Pick<
  ViewProps,
  | 'onStartShouldSetResponder'
  | 'onResponderGrant'
  | 'onResponderMove'
  | 'onResponderRelease'
  | 'onResponderTerminate'
  | 'onResponderTerminationRequest'
>;

/**
 * The responder handlers for a view laid over a chart that reads a point by touch, shared by the
 * board's yield curve and a fund's price chart:
 *
 * - a tap selects the nearest point, or clears the selection when it is already the selected one;
 * - a mostly horizontal drag scrubs: the selection follows the finger;
 * - a mostly vertical drag is left to the screen's list (it asks to take over, and the chart lets
 *   it), so it still scrolls and pulls to refresh, and the last selection stays.
 *
 * Nothing changes when the finger lands, since the touch may still turn into a vertical scroll.
 */
export function useChartTouch({ keyAt, selectedKey, onSelect }: ChartTouchOptions): ChartTouchHandlers {
  const touch = useRef<Touch | null>(null);

  const onResponderGrant = (event: GestureResponderEvent) => {
    const { pageX, pageY, locationX } = event.nativeEvent;
    touch.current = { originPageX: pageX - locationX, startPageX: pageX, startPageY: pageY, kind: 'tap' };
  };

  const onResponderMove = (event: GestureResponderEvent) => {
    const current = touch.current;
    if (current === null || current.kind === 'scroll') return;
    const { pageX, pageY } = event.nativeEvent;
    if (current.kind === 'tap') {
      current.kind = touchKindAfterMove(pageX - current.startPageX, pageY - current.startPageY);
      if (current.kind !== 'scrub') return;
    }
    const key = keyAt(pageX - current.originPageX);
    if (key !== null && key !== selectedKey) onSelect(key);
  };

  const onResponderRelease = () => {
    const current = touch.current;
    touch.current = null;
    if (current === null || current.kind !== 'tap') return;
    const key = keyAt(current.startPageX - current.originPageX);
    if (key === null) return;
    onSelect(key === selectedKey ? null : key);
  };

  // The list took over (a vertical scroll or pull to refresh): keep the last selection.
  const onResponderTerminate = () => {
    touch.current = null;
  };

  return {
    onStartShouldSetResponder: () => true,
    onResponderGrant,
    onResponderMove,
    onResponderRelease,
    onResponderTerminate,
    onResponderTerminationRequest: () => true,
  };
}
