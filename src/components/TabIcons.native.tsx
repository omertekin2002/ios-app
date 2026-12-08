import { View, type ColorValue } from 'react-native';

import { VadeSymbolView } from '../../modules/vade-native/src/index';

type IconProps = { color: ColorValue; size: number };

/**
 * The tab bar icons on iOS: SF Symbols drawn by the native module, so the app links no SVG renderer.
 * The web build uses `TabIcons.tsx`. Without the native module (a build that left it out) each icon
 * is an empty box of the same size, so the tab bar keeps its layout.
 */

/** A rising curve, for the futures board. */
export function FuturesTabIcon({ color, size }: IconProps) {
  if (VadeSymbolView === null) return <View style={{ width: size, height: size }} />;
  return (
    <VadeSymbolView name="chart.line.uptrend.xyaxis" size={size} color={color} style={{ width: size, height: size }} />
  );
}

/** A list, for the fund list. */
export function FundsTabIcon({ color, size }: IconProps) {
  if (VadeSymbolView === null) return <View style={{ width: size, height: size }} />;
  return <VadeSymbolView name="line.3.horizontal" size={size} color={color} style={{ width: size, height: size }} />;
}
