import { View, type ColorValue } from 'react-native';

import { VadeSymbolView } from '../../modules/vade-native/src/index';

export type BellIconProps = { color: ColorValue; filled: boolean };

const SIZE = 15;
const BOX = { width: SIZE, height: SIZE } as const;

/**
 * The board's spot alert bell on iOS: an SF Symbol drawn by the native module, so the app links no
 * SVG renderer. The web build uses `BellIcon.tsx`. Without the native module it is an empty box of
 * the same size, so the button keeps its layout.
 */
export function BellIcon({ color, filled }: BellIconProps) {
  if (VadeSymbolView === null) return <View style={BOX} />;
  return <VadeSymbolView name={filled ? 'bell.fill' : 'bell'} size={SIZE} color={color} style={BOX} />;
}
