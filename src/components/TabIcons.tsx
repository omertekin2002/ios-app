import type { ColorValue } from 'react-native';
import Svg, { Path } from 'react-native-svg';

type IconProps = { color: ColorValue; size: number };

/** A rising curve, for the futures board. */
export function FuturesTabIcon({ color, size }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M3 19 L9 13 L13 16 L21 6" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

/** A list, for the fund list. */
export function FundsTabIcon({ color, size }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M4 6 H20 M4 12 H20 M4 18 H20" stroke={color} strokeWidth={2} strokeLinecap="round" />
    </Svg>
  );
}
