/**
 * Vade's native iOS engine, or `null`s where it isn't there (web, `node --test`, a build without
 * the native module).
 *
 * Nothing from React Native or Expo is imported at the top, and `expo-modules-core` is never
 * loaded: the module is read straight from the `expo` global Expo's native runtime installs, and
 * the views are registered with React Native's `NativeComponentRegistry` from their static view
 * configs, only under the React Native runtime, through a lazy `require`. So Node can import this
 * file (and any pure module that imports it) without evaluating React Native code. The web build
 * resolves the package to `index.web.ts` through the `browser` field.
 */

import type { ComponentType } from 'react';

import type {
  NativeKeyValueStorage,
  VadeChartViewComponent,
  VadeChartViewProps,
  VadeFundsListViewComponent,
  VadeFundsListViewProps,
  VadeNativeModule,
  VadeNotifications,
  VadeSymbolViewComponent,
  VadeSymbolViewProps,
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

const MODULE_NAME = 'VadeNative';

/** The parts of the `expo` global (installed by Expo's native runtime) this file reads. */
type ExpoGlobal = {
  modules?: Record<string, unknown>;
  __expo_app_identifier__?: string;
  getViewConfig?: (
    moduleName: string,
    viewName?: string,
  ) => {
    validAttributes: Record<string, unknown>;
    directEventTypes: Record<string, { registrationName: string }>;
  } | null;
};

/** The parts of React Native this file uses. */
type ReactNativeParts = {
  TurboModuleRegistry: { get<T>(name: string): T | null };
  NativeComponentRegistry: {
    get<P>(
      name: string,
      viewConfigProvider: () => {
        uiViewClassName: string;
        validAttributes?: Record<string, true>;
        directEventTypes?: Record<string, { registrationName: string }>;
      },
    ): ComponentType<P>;
  };
};

/** True only under React Native / Expo native runtime, never in Node or a browser. */
function isReactNativeRuntime(): boolean {
  const g = globalThis as { navigator?: { product?: unknown }; expo?: { modules?: unknown } };
  if (g.navigator?.product === 'ReactNative') return true;
  return typeof window === 'undefined' ? false : g.expo?.modules != null && typeof document === 'undefined';
}

function expoGlobal(): ExpoGlobal | undefined {
  return (globalThis as { expo?: ExpoGlobal }).expo;
}

/** React Native, required only under its own runtime (`null` elsewhere or if it can't load). */
function reactNative(): ReactNativeParts | null {
  if (!isReactNativeRuntime()) return null;
  try {
    return require('react-native') as ReactNativeParts;
  } catch {
    return null;
  }
}

function readModule(): VadeNativeModule | null {
  return (expoGlobal()?.modules?.[MODULE_NAME] as VadeNativeModule | undefined) ?? null;
}

/**
 * The native module from the `expo` global. Expo's native side installs the global before the
 * bundle runs; if it hasn't (as `expo-modules-core`'s `ensureNativeModulesAreInstalled`), ask its
 * TurboModule to install the modules now, then read again.
 */
function loadModule(): VadeNativeModule | null {
  if (!isReactNativeRuntime()) return null;
  const installed = readModule();
  if (installed !== null || expoGlobal() !== undefined) return installed;
  try {
    reactNative()
      ?.TurboModuleRegistry.get<{ installModules?: () => void }>('ExpoModulesCore')
      ?.installModules?.();
  } catch {
    return null;
  }
  return readModule();
}

/** The native module, or `null` where there is none. */
export const VadeNative: VadeNativeModule | null = loadModule();

/** Whether the native module is there (an iOS build that includes `modules/vade-native`). */
export const isAvailable: boolean = VadeNative !== null;

/** Where registered views are kept across fast refreshes, which re-run this file. */
const VIEW_REGISTRY_KEY = '__vadeNativeViewComponents';

/**
 * One of the module's native views as a React Native host component, registered under the name
 * `expo-modules-core` gives it (`ViewManagerAdapter_VadeNative_<view>`, plus the app identifier
 * when there is one), from the view config the native module declares. Every declared prop is a
 * plain attribute: React Native compares arrays and objects by value and sends them as they are.
 */
function nativeView<P>(viewName: string): ComponentType<P> | null {
  const expo = expoGlobal();
  const rn = reactNative();
  if (VadeNative === null || expo === undefined || rn === null) return null;
  const appIdentifier = expo.__expo_app_identifier__ ?? '';
  const name = `ViewManagerAdapter_${MODULE_NAME}_${viewName}${appIdentifier === '' ? '' : `_${appIdentifier}`}`;

  const g = globalThis as { [VIEW_REGISTRY_KEY]?: Map<string, unknown> };
  let registry = g[VIEW_REGISTRY_KEY];
  if (registry === undefined) {
    registry = new Map();
    g[VIEW_REGISTRY_KEY] = registry;
  }
  const registered = registry.get(name);
  if (registered !== undefined) return registered as ComponentType<P>;

  let component: ComponentType<P>;
  try {
    component = rn.NativeComponentRegistry.get<P>(name, () => {
      const config = expo.getViewConfig?.(MODULE_NAME, viewName) ?? null;
      if (config === null) return { uiViewClassName: name };
      const validAttributes: Record<string, true> = {};
      for (const key of Object.keys(config.validAttributes)) validAttributes[key] = true;
      return { uiViewClassName: name, validAttributes, directEventTypes: config.directEventTypes };
    });
  } catch {
    // Already registered under this name (by another copy of this file): a host component is its name.
    component = name as unknown as ComponentType<P>;
  }
  registry.set(name, component);
  return component;
}

/** The Core Animation chart, or `null` where the native module isn't there. */
export const VadeChartView: VadeChartViewComponent | null = nativeView<VadeChartViewProps>('VadeChartView');

/** An SF Symbol, or `null` where the native module isn't there. */
export const VadeSymbolView: VadeSymbolViewComponent | null = nativeView<VadeSymbolViewProps>('VadeSymbolView');

/** The Funds tab's native list, or `null` where the native module isn't there. */
export const VadeFundsListView: VadeFundsListViewComponent | null =
  nativeView<VadeFundsListViewProps>('VadeFundsListView');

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

/**
 * Local notifications through the native module (`UNUserNotificationCenter`), or `null` where the
 * native module isn't there. Each call never rejects: a native error reads as not allowed, or not
 * posted. A tapped notification's path waits in the engine until `onTap` takes it, and the engine's
 * `onNotificationTap` event says when one is waiting, so a tap is neither lost nor opened twice.
 */
export const vadeNotifications: VadeNotifications | null =
  VadeNative === null
    ? null
    : {
        getPermission: async () => {
          try {
            return await VadeNative.getNotificationPermission();
          } catch {
            return 'denied';
          }
        },
        requestPermission: async () => {
          try {
            return await VadeNative.requestNotificationPermission();
          } catch {
            return 'denied';
          }
        },
        post: async (id, title, body, path) => {
          try {
            return await VadeNative.postNotification(id, title, body, path);
          } catch {
            return false;
          }
        },
        onTap: (listener) => {
          let active = true;
          // Takes the waiting tap, if any: the engine hands each one out once.
          const take = () => {
            if (!active) return;
            let path: string | null = null;
            try {
              path = VadeNative.consumeNotificationPathSync?.() ?? null;
            } catch {
              path = null;
            }
            if (path !== null && path !== '') listener(path);
          };
          let subscription: { remove(): void } | null = null;
          try {
            subscription = VadeNative.addListener?.('onNotificationTap', take) ?? null;
          } catch {
            subscription = null;
          }
          // A tap that came in after the launch link was read but before this subscription.
          take();
          return () => {
            active = false;
            subscription?.remove();
          };
        },
      };
