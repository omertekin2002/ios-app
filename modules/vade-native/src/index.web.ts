/**
 * The web build of `vade-native`: there is no native engine, so everything is `null` and the app
 * uses its JavaScript paths. Imports nothing from React Native or Expo.
 */

import type {
  NativeKeyValueStorage,
  VadeChartViewComponent,
  VadeFundsListViewComponent,
  VadeNativeModule,
  VadeSymbolViewComponent,
} from './VadeNative.types.ts';

export type {
  BootTimings,
  CachedFundsIndex,
  CachedFundsSummary,
  CachedMarket,
  CachedMarketSnapshot,
  ChartGridLine,
  ChartSelectKeyEvent,
  ChartSpotLine,
  ChartStepEvent,
  ChartTouchPoint,
  ChartXLabel,
  ChartXY,
  ChartYLabel,
  ConsumedFetchResult,
  ConsumedMarketFetchResult,
  EdgeInsets,
  FetchResult,
  FundsIndexEntry,
  FundsIndexJson,
  FundsIndexResult,
  FundsPressEvent,
  FundsResultsChangeEvent,
  IndexedLatestPrice,
  LocaleSeparators,
  MarketFetchResult,
  NativeFundDetail,
  NativeFundReturns,
  NativeFundsIndexResult,
  NativeKeyValueStorage,
  NativeMarket,
  NativeMarketContract,
  NativeMarketSnapshot,
  NativeMarketSpot,
  NativeUmbrellaSummary,
  VadeChartViewComponent,
  VadeChartViewProps,
  VadeFundsListViewComponent,
  VadeFundsListViewProps,
  VadeNativeModule,
  VadeSymbolViewComponent,
  VadeSymbolViewProps,
} from './VadeNative.types.ts';

export const VadeNative: VadeNativeModule | null = null;
export const isAvailable: boolean = false;
export const VadeChartView: VadeChartViewComponent | null = null;
export const VadeSymbolView: VadeSymbolViewComponent | null = null;
export const VadeFundsListView: VadeFundsListViewComponent | null = null;
export const nativeKeyValueStorage: NativeKeyValueStorage | null = null;
