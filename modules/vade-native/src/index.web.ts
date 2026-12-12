/**
 * The web build of `vade-native`: there is no native engine, so everything is `null` and the app
 * uses its JavaScript paths, except {@link vadeNotifications}, which the browser's `Notification`
 * API serves so the end-to-end tests can drive the alerts' "Notify me" switch. Imports nothing from
 * React Native or Expo.
 */

import type {
  NativeKeyValueStorage,
  VadeChartViewComponent,
  VadeFundsListViewComponent,
  NotificationPermissionStatus,
  VadeNativeModule,
  VadeNotifications,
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
  NotificationPermissionStatus,
  VadeChartViewComponent,
  VadeChartViewProps,
  VadeFundsListViewComponent,
  VadeFundsListViewProps,
  VadeNativeModule,
  VadeNotifications,
  VadeSymbolViewComponent,
  VadeSymbolViewProps,
} from './VadeNative.types.ts';

export const VadeNative: VadeNativeModule | null = null;
export const isAvailable: boolean = false;
export const VadeChartView: VadeChartViewComponent | null = null;
export const VadeSymbolView: VadeSymbolViewComponent | null = null;
export const VadeFundsListView: VadeFundsListViewComponent | null = null;
export const nativeKeyValueStorage: NativeKeyValueStorage | null = null;

/** The parts of the browser's `Notification` API used here. */
type BrowserNotification = {
  readonly permission: string;
  requestPermission(): Promise<string>;
  new (title: string, options?: { body?: string; tag?: string }): unknown;
};

function browserNotification(): BrowserNotification | null {
  const candidate = (globalThis as { Notification?: unknown }).Notification;
  return typeof candidate === 'function' ? (candidate as unknown as BrowserNotification) : null;
}

/** The browser's `default` is iOS's "not determined": the user hasn't been asked yet. */
function statusOf(permission: string): NotificationPermissionStatus {
  if (permission === 'granted') return 'granted';
  if (permission === 'denied') return 'denied';
  return 'undetermined';
}

/**
 * Local notifications through the browser's `Notification` API (the `tag` is the id, so the same id
 * replaces an earlier notification), or `null` in a browser without it. Never rejects.
 */
export const vadeNotifications: VadeNotifications | null =
  browserNotification() === null
    ? null
    : {
        getPermission: async () => {
          try {
            return statusOf(browserNotification()?.permission ?? 'denied');
          } catch {
            return 'denied';
          }
        },
        requestPermission: async () => {
          try {
            const api = browserNotification();
            return api === null ? 'denied' : statusOf(await api.requestPermission());
          } catch {
            return 'denied';
          }
        },
        post: async (id, title, body) => {
          try {
            const api = browserNotification();
            if (api === null || api.permission !== 'granted') return false;
            new api(title, { body, tag: id });
            return true;
          } catch {
            return false;
          }
        },
      };
