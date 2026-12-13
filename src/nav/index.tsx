/**
 * The navigation API the screens use, on the web and under `tsc`: Expo Router's own, unchanged.
 *
 * iOS resolves `index.native.tsx` instead, which implements the same calls on `react-native-screens`
 * so the app's iOS bundle loads no Expo Router. Import this module extensionless (`'../nav'`) so
 * Metro can pick the file per platform; the types every screen is checked against are these.
 *
 * This file is `.tsx`, not `.ts`, though it has no JSX: Metro tries every platform variant of one
 * extension before the next (`index.ios.ts`, `index.native.ts`, `index.ts`, then the `.tsx` ones),
 * so an `index.ts` here would win over `index.native.tsx` on iOS too.
 */
export {
  DarkTheme,
  DefaultTheme,
  Stack,
  ThemeProvider,
  useFocusEffect,
  useIsFocused,
  useLocalSearchParams,
  useRouter,
  useTheme,
} from 'expo-router';
