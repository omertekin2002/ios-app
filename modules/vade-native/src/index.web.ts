/**
 * The web build of `vade-native`: there is no native engine, so everything is `null` and the app
 * uses its JavaScript paths. Imports nothing from React Native or Expo.
 */

import type {
  NativeKeyValueStorage,
  VadeChartViewComponent,
  VadeNativeModule,
  VadeSymbolViewComponent,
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

export const VadeNative: VadeNativeModule | null = null;
export const isAvailable: boolean = false;
export const VadeChartView: VadeChartViewComponent | null = null;
export const VadeSymbolView: VadeSymbolViewComponent | null = null;
export const nativeKeyValueStorage: NativeKeyValueStorage | null = null;
