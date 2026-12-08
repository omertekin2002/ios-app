import type { ColorValue } from 'react-native';
import Svg, { Path } from 'react-native-svg';

export type BellIconProps = { color: ColorValue; filled: boolean };

/**
 * A bell for the board's spot alert button, filled when an alert is set.
 * iOS resolves `BellIcon.native.tsx` (SF Symbols) so the iOS build links no SVG renderer.
 */
export function BellIcon({ color, filled }: BellIconProps) {
  return (
    <Svg width={15} height={15} viewBox="0 0 24 24" fill="none">
      <Path
        d="M18 8 A6 6 0 0 0 6 8 C6 15 3 17 3 17 H21 C21 17 18 15 18 8 Z"
        stroke={color}
        fill={filled ? color : 'none'}
        strokeWidth={2}
        strokeLinejoin="round"
      />
      <Path d="M10 21 A2.2 2.2 0 0 0 14 21" stroke={color} strokeWidth={2} strokeLinecap="round" />
    </Svg>
  );
}
