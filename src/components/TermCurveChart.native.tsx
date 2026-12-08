import { useTheme } from '../nav';
import { memo, useCallback, useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Pressable, StyleSheet, Text, View, type ColorValue, type LayoutChangeEvent } from 'react-native';

import type {
  ChartGridLine,
  ChartSelectKeyEvent,
  ChartSpotLine,
  ChartXLabel,
  ChartYLabel,
} from '../../modules/vade-native/src/index';
import { VadeChartView } from '../../modules/vade-native/src/index';
import { useTextScale } from '../hooks/useTextScale.ts';
import { CURVE_READOUT_HINT, CURVE_STEP_HINT } from '../lib/curve.ts';
import { readoutLinesOf, readoutMinHeight } from '../lib/text-scale.ts';
// Types only (erased when bundled): the web chart's props, so both builds take the same ones.
import type { ChartPoint, TermCurveChartProps } from './TermCurveChart.tsx';

export type { ChartPoint, TermChartLayout, TermCurveChartProps } from './TermCurveChart.tsx';

/** Height of the chart itself, at every text size; the width follows the screen. */
export const CHART_HEIGHT = 160;

/** The theme colours the native chart draws with, any opacity baked in. */
export type NativeChartColors = {
  lineColor: ColorValue;
  gridColor: ColorValue;
  labelColor: ColorValue;
  spotColor: ColorValue;
  guideColor: ColorValue;
  dotStrokeColor: ColorValue;
};

/**
 * `color` at `alpha` opacity, for a theme colour written as `rgb(…)`, `rgba(…)` or `#rgb`/`#rrggbb`;
 * anything else (a platform colour) is returned as it is.
 */
export function withAlpha(color: ColorValue, alpha: number): ColorValue {
  if (typeof color !== 'string') return color;
  const value = color.trim();
  const rgb = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(value);
  if (rgb !== null) {
    const base = rgb[4] === undefined ? 1 : Number(rgb[4]);
    return `rgba(${rgb[1]}, ${rgb[2]}, ${rgb[3]}, ${round3(base * alpha)})`;
  }
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value);
  if (hex !== null) {
    const digits = hex[1].length === 3 ? [...hex[1]].map((digit) => digit + digit).join('') : hex[1];
    const r = parseInt(digits.slice(0, 2), 16);
    const g = parseInt(digits.slice(2, 4), 16);
    const b = parseInt(digits.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${round3(alpha)})`;
  }
  return color;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * The colours of the SVG charts on the web, for the native chart: the curve in the primary colour,
 * grid lines in the border colour, the labels at 70%, the dashed spot line at 60% and the guide at
 * 35% of the text colour, and the selected dot ringed in the background colour.
 */
export function nativeChartColorsOf(colors: {
  primary: ColorValue;
  border: ColorValue;
  text: ColorValue;
  background: ColorValue;
}): NativeChartColors {
  return {
    lineColor: colors.primary,
    gridColor: colors.border,
    labelColor: withAlpha(colors.text, 0.7),
    spotColor: withAlpha(colors.text, 0.6),
    guideColor: withAlpha(colors.text, 0.35),
    dotStrokeColor: colors.background,
  };
}


// MARK: - Shared with `PriceChart.native.tsx`

/** A point's read-out line, and what VoiceOver reads for it as the chart's value. */
export type ChartReadoutText = { text: string; accessibilityLabel: string };

/**
 * What the native view draws, in the flat arrays it takes (one prop each, cheap to send): built
 * once per layout, never with the selection.
 */
export type NativeChartDrawing = {
  /** Every run's points as `x, y, x, y, …`, one run after another. */
  segmentXY: number[];
  /** How many points each run has, in order. */
  segmentCounts: number[];
  /** The dots as `x, y, x, y, …`. */
  dotXY: number[];
  /** The points a touch or a VoiceOver step can select, in x order, as `x, y, x, y, …`. */
  touchXY: number[];
  /** Each touch point's key, what `onSelectKey` reports. */
  touchKeys: string[];
  /** Each touch point's read-out for VoiceOver, in `touchKeys` order. */
  a11yValues: string[];
  gridLines: ChartGridLine[];
  yLabels: ChartYLabel[];
  xLabels: ChartXLabel[];
  /** Left out (not `null`) without one. */
  spotLine: ChartSpotLine | undefined;
};

/** `points` as `x, y, x, y, …`. */
export function packXY(points: readonly { x: number; y: number }[]): number[] {
  const packed = new Array<number>(points.length * 2);
  for (let i = 0; i < points.length; i++) {
    const point = points[i]!;
    packed[2 * i] = point.x;
    packed[2 * i + 1] = point.y;
  }
  return packed;
}

/** The axis labels, as the native view takes them. */
export function axisLabelsOf(layout: {
  yTicks: readonly { position: number }[];
  yLabels: readonly { y: number; text: string }[];
  xLabels: readonly { x: number; text: string }[];
}): { gridLines: ChartGridLine[]; yLabels: ChartYLabel[]; xLabels: ChartXLabel[] } {
  return {
    gridLines: layout.yTicks.map((tick) => ({ y: tick.position })),
    yLabels: layout.yLabels.map((label) => ({ y: label.y, text: label.text })),
    xLabels: layout.xLabels.map((label, i) => ({
      x: label.x,
      text: label.text,
      align: layout.xLabels.length === 1 ? 'middle' : i === 0 ? 'start' : 'end',
    })),
  };
}

type SelectionState = {
  /** The chart's `resetKey` when the selection was made; another one shows nothing selected. */
  readonly resetKey: string;
  readonly key: string | null;
};

/**
 * The selected point's key, kept outside React state: the native view reports it (it has already
 * drawn it), and only the read-out line reads it, so a scrub re-renders the read-out and nothing else.
 */
export type ChartSelection = {
  get(): SelectionState;
  subscribe(listener: () => void): () => void;
  select(resetKey: string, key: string | null): void;
};

const NOTHING_SELECTED: SelectionState = { resetKey: '', key: null };

function createChartSelection(): ChartSelection {
  let state = NOTHING_SELECTED;
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    select(resetKey, key) {
      if (state.resetKey === resetKey && state.key === key) return;
      state = { resetKey, key };
      for (const listener of [...listeners]) listener();
    },
  };
}

/** A chart's selection, the same object for the chart's lifetime. */
export function useChartSelection(): ChartSelection {
  const [selection] = useState(createChartSelection);
  return selection;
}

/**
 * The selected key's position in `keys`, or `-1` with nothing selected. A selection made under
 * another `resetKey` (another market, another fund) is nothing; one whose key a refresh dropped is
 * cleared, as the native view clears it.
 */
export function useSelectedIndex(
  selection: ChartSelection,
  resetKey: string,
  indexOf: (key: string) => number,
): number {
  const state = useSyncExternalStore(selection.subscribe, selection.get, selection.get);
  const key = state.resetKey === resetKey ? state.key : null;
  const index = key === null ? -1 : indexOf(key);
  const dropped = key !== null && index < 0;
  useLayoutEffect(() => {
    if (dropped) selection.select(resetKey, null);
  }, [dropped, selection, resetKey]);
  return index;
}

type ChartCanvasProps = {
  width: number;
  height: number;
  plotLeft: number;
  plotRight: number;
  plotTop: number;
  plotBottom: number;
  drawing: NativeChartDrawing;
  colors: NativeChartColors;
  labelFontSize: number;
  dotRadius: number;
  a11yLabel: string;
  a11yHint: string;
  testID: string;
  /** Changing it clears the view's selection. */
  resetKey: string;
  onSelectKey: (event: ChartSelectKeyEvent) => void;
};

/**
 * The native chart, given only what it draws: memoized, and never given the selection. A touch, a
 * scrub or a VoiceOver step is drawn and stepped by the view itself (guide line, selected dot and
 * VoiceOver's value from `a11yValues`), so it re-renders this zero times and sends the view no props.
 * A build without the native module gets the chart's summary as one element instead.
 */
export const ChartCanvas = memo(function ChartCanvas({
  width,
  height,
  plotLeft,
  plotRight,
  plotTop,
  plotBottom,
  drawing,
  colors,
  labelFontSize,
  dotRadius,
  a11yLabel,
  a11yHint,
  testID,
  resetKey,
  onSelectKey,
}: ChartCanvasProps) {
  if (VadeChartView === null) {
    return (
      <View
        style={StyleSheet.absoluteFill}
        accessible
        accessibilityRole="image"
        accessibilityLabel={a11yLabel}
        testID={testID}
      />
    );
  }
  return (
    <VadeChartView
      style={StyleSheet.absoluteFill}
      chartWidth={width}
      chartHeight={height}
      plotLeft={plotLeft}
      plotRight={plotRight}
      plotTop={plotTop}
      plotBottom={plotBottom}
      segmentXY={drawing.segmentXY}
      segmentCounts={drawing.segmentCounts}
      dotXY={drawing.dotXY}
      touchXY={drawing.touchXY}
      touchKeys={drawing.touchKeys}
      a11yValues={drawing.a11yValues}
      gridLines={drawing.gridLines}
      yLabels={drawing.yLabels}
      xLabels={drawing.xLabels}
      spotLine={drawing.spotLine}
      lineColor={colors.lineColor}
      gridColor={colors.gridColor}
      labelColor={colors.labelColor}
      spotColor={colors.spotColor}
      guideColor={colors.guideColor}
      dotStrokeColor={colors.dotStrokeColor}
      labelFontSize={labelFontSize}
      lineWidth={2}
      dotRadius={dotRadius}
      selectedDotRadius={6}
      a11yLabel={a11yLabel}
      a11yHint={a11yHint}
      adjustable
      chartTestID={testID}
      resetKey={resetKey}
      onSelectKey={onSelectKey}
    />
  );
});

// MARK: - Term curve

/**
 * A curve across maturities, shared by the board's yield curve and price curve, drawn on iOS by the
 * native Core Animation chart (`VadeChartView`) instead of SVG: the same layout, labels, colours,
 * read-out and VoiceOver behaviour as the web build's `TermCurveChart.tsx`.
 *
 * The native view follows a finger at display rate: it moves the guide line and the selected dot
 * itself, steps through the contracts for VoiceOver itself (reading each one's read-out), and
 * reports the picked contract only when it changes. Only the read-out line re-renders for it; the
 * chart view gets no props. A mostly vertical drag is left to the board's list.
 *
 * The first frame is laid out for the window's width less the side padding, so the chart is drawn
 * at once; its own layout corrects the width if the container is narrower.
 */
export function TermCurveChart<P extends ChartPoint>({
  title,
  testID,
  accessibilityLabel,
  enough,
  emptyText,
  layoutFor,
  readoutOf,
  resetKey,
  onOpen,
}: TermCurveChartProps<P>) {
  const { colors } = useTheme();
  const { fontScale, chartLabels: labels, windowWidth } = useTextScale();
  const [width, setWidth] = useState(() => Math.max(0, windowWidth - 40));
  const selection = useChartSelection();

  const layout = useMemo(() => layoutFor(width, labels), [layoutFor, width, labels]);
  const readouts = useMemo<ChartReadoutText[]>(
    () => layout.points.map((point) => readoutOf(point)),
    [layout, readoutOf],
  );
  // Enough lines for the hint and every point's read-out, so selecting one never moves the chart.
  const readoutHeight = useMemo(() => {
    const texts = [CURVE_READOUT_HINT, ...readouts.map((readout) => readout.text)];
    return readoutMinHeight(fontScale, readoutLinesOf(texts, width, fontScale));
  }, [readouts, width, fontScale]);

  // What the native view draws, rebuilt only with the layout: one run through every point, a dot on each.
  const drawing = useMemo<NativeChartDrawing>(() => {
    const placed = packXY(layout.points);
    const spot = layout.spot ?? null;
    return {
      segmentXY: placed,
      segmentCounts: layout.points.length > 0 ? [layout.points.length] : [],
      dotXY: placed,
      touchXY: placed,
      touchKeys: layout.points.map((point) => point.symbol),
      a11yValues: readouts.map((readout) => readout.accessibilityLabel),
      ...axisLabelsOf(layout),
      spotLine: spot === null ? undefined : { y: spot.y, label: spot.text, labelAbove: spot.labelAbove },
    };
  }, [layout, readouts]);
  const chartColors = useMemo(() => nativeChartColorsOf(colors), [colors]);

  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const measured = Math.round(event.nativeEvent.layout.width);
    setWidth((current) => (measured === current ? current : measured));
  }, []);

  // The native view has already drawn the pick; this only updates the read-out line.
  const onSelectKey = useCallback(
    (event: ChartSelectKeyEvent) => selection.select(resetKey, event.nativeEvent.key),
    [selection, resetKey],
  );

  if (!enough) {
    return (
      <View
        style={styles.container}
        accessible
        accessibilityRole="image"
        accessibilityLabel={accessibilityLabel}
        testID={testID}>
        <Text style={[styles.title, { color: colors.text }]} testID={`${testID}-title`}>
          {title}
        </Text>
        <Text style={[styles.empty, { color: colors.text }]} testID={`${testID}-empty`}>
          {emptyText}
        </Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <Text style={[styles.title, { color: colors.text }]} accessibilityRole="header" testID={`${testID}-title`}>
        {title}
      </Text>
      <TermReadout
        selection={selection}
        resetKey={resetKey}
        keys={drawing.touchKeys}
        readouts={readouts}
        minHeight={readoutHeight}
        textColor={colors.text}
        linkColor={colors.primary}
        onOpen={onOpen}
      />
      <View style={styles.chart} onLayout={onLayout}>
        <ChartCanvas
          width={width}
          height={CHART_HEIGHT}
          plotLeft={layout.plot.left}
          plotRight={layout.plot.left + layout.plot.width}
          plotTop={layout.plot.top}
          plotBottom={layout.plot.top + layout.plot.height}
          drawing={drawing}
          colors={chartColors}
          labelFontSize={labels.size}
          dotRadius={3}
          a11yLabel={accessibilityLabel}
          a11yHint={CURVE_STEP_HINT}
          testID={testID}
          resetKey={resetKey}
          onSelectKey={onSelectKey}
        />
      </View>
    </View>
  );
}

type TermReadoutProps = {
  selection: ChartSelection;
  resetKey: string;
  /** Each point's symbol, in the chart's order. */
  keys: readonly string[];
  readouts: readonly ChartReadoutText[];
  minHeight: number;
  textColor: ColorValue;
  linkColor: ColorValue;
  onOpen: (symbol: string) => void;
};

const readoutButtonStyle = ({ pressed }: { pressed: boolean }) => [styles.readoutButton, pressed && styles.pressed];

/**
 * The read-out line above the curve: the selected contract's symbol, value and days (tapping it
 * opens the contract), or a hint before a selection. The only part of the chart a scrub re-renders.
 */
const TermReadout = memo(function TermReadout({
  selection,
  resetKey,
  keys,
  readouts,
  minHeight,
  textColor,
  linkColor,
  onOpen,
}: TermReadoutProps) {
  const indexOf = useCallback((key: string) => keys.indexOf(key), [keys]);
  const index = useSelectedIndex(selection, resetKey, indexOf);
  const symbol = index < 0 ? null : (keys[index] ?? null);
  const readout = index < 0 ? null : (readouts[index] ?? null);
  const open = useCallback(() => {
    if (symbol !== null) onOpen(symbol);
  }, [onOpen, symbol]);
  const lineStyle = useMemo(() => [styles.readoutLine, { minHeight }], [minHeight]);
  return (
    <View style={lineStyle}>
      {symbol !== null && readout !== null ? (
        <Pressable
          onPress={open}
          style={readoutButtonStyle}
          accessibilityRole="button"
          accessibilityLabel={readout.accessibilityLabel}
          accessibilityHint="Shows contract details"
          hitSlop={8}
          testID="curve-readout">
          <Text style={[styles.readout, { color: linkColor }]}>{readout.text}</Text>
        </Pressable>
      ) : (
        <Text style={[styles.hint, { color: textColor }]} testID="curve-readout-hint">
          {CURVE_READOUT_HINT}
        </Text>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  container: { paddingHorizontal: 20, paddingBottom: 12 },
  title: { fontSize: 13, fontWeight: '600', opacity: 0.6, marginBottom: 4 },
  // Its minHeight follows the text size: 20 at the default size.
  readoutLine: { justifyContent: 'center', alignItems: 'flex-start' },
  readoutButton: { maxWidth: '100%' },
  pressed: { opacity: 0.5 },
  readout: { fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'] },
  hint: { fontSize: 13, opacity: 0.5 },
  chart: { height: CHART_HEIGHT },
  empty: { fontSize: 13, opacity: 0.6, paddingVertical: 12 },
});
