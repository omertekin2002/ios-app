/**
 * Vade's native iOS engine, or `null`s where it isn't there (web, `node --test`, a build without
 * the native module).
 *
 * Nothing from React Native or Expo is imported at the top: the module is looked up only under the
 * React Native runtime, through a lazy `require`, so Node can import this file (and any pure module
 * that imports it) without evaluating React Native code. The web build resolves the package to
 * `index.web.ts` through the `browser` field.
 */

import type {
  NativeKeyValueStorage,
  VadeChartViewComponent,
  VadeChartViewProps,
  VadeNativeModule,
  VadeSymbolViewComponent,
  VadeSymbolViewProps,
} from './VadeNative.types.ts';

export type {
  BootTimings,
  CachedFundsIndex,
  CachedMarket,
  ChartGridLine,
  ChartSelectKeyEvent,
  ChartSpotLine,
  ChartStepEvent,
  ChartTouchPoint,
  ChartXLabel,
  ChartXY,
  ChartYLabel,
  ConsumedFetchResult,
  FetchResult,
  FundsIndexEntry,
  FundsIndexJson,
  FundsIndexResult,
  IndexedLatestPrice,
  LocaleSeparators,
  NativeKeyValueStorage,
  VadeChartViewComponent,
  VadeChartViewProps,
  VadeNativeModule,
  VadeSymbolViewComponent,
  VadeSymbolViewProps,
} from './VadeNative.types.ts';

/** The parts of `expo-modules-core` this file uses. */
type ExpoModulesCore = {
  requireOptionalNativeModule<T>(moduleName: string): T | null;
  requireNativeViewManager<P>(moduleName: string, viewName?: string): import('react').ComponentType<P>;
};

/** True only under React Native / Expo native runtime, never in Node or a browser. */
function isReactNativeRuntime(): boolean {
  const g = globalThis as { navigator?: { product?: unknown }; expo?: { modules?: unknown } };
  if (g.navigator?.product === 'ReactNative') return true;
  return typeof window === 'undefined' ? false : g.expo?.modules != null && typeof document === 'undefined';
}

function loadExpoModulesCore(): ExpoModulesCore | null {
  if (!isReactNativeRuntime()) return null;
  try {
    return require('expo-modules-core') as ExpoModulesCore;
  } catch {
    return null;
  }
}

const core = loadExpoModulesCore();

/** The native module, or `null` where there is none. */
export const VadeNative: VadeNativeModule | null =
  core?.requireOptionalNativeModule<VadeNativeModule>('VadeNative') ?? null;

/** Whether the native module is there (an iOS build that includes `modules/vade-native`). */
export const isAvailable: boolean = VadeNative !== null;

/** The Core Animation chart, or `null` where the native module isn't there. */
export const VadeChartView: VadeChartViewComponent | null =
  core !== null && isAvailable ? core.requireNativeViewManager<VadeChartViewProps>('VadeNative', 'VadeChartView') : null;

/** An SF Symbol, or `null` where the native module isn't there. */
export const VadeSymbolView: VadeSymbolViewComponent | null =
  core !== null && isAvailable ? core.requireNativeViewManager<VadeSymbolViewProps>('VadeNative', 'VadeSymbolView') : null;

/**
 * The native store behind AsyncStorage's `getItem`/`setItem`/`removeItem`, for the app's injected
 * `KeyValueStorage`; `null` where the native module isn't there.
 */
export const nativeKeyValueStorage: NativeKeyValueStorage | null =
  VadeNative === null
    ? null
    : {
        getItem: async (key) => VadeNative.getStringSync(key),
        setItem: async (key, value) => VadeNative.setStringSync(key, value),
        removeItem: async (key) => VadeNative.removeSync(key),
      };
