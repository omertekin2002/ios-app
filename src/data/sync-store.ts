/**
 * The app's key-value store, readable synchronously so the first frame can show saved data.
 *
 * - iOS with the native engine: `VadeNative`'s in-memory store (filled at launch, written to disk in
 *   the background). It already imported the values the app saved with AsyncStorage before, so
 *   every iOS read and write goes through it, never through AsyncStorage, and no value is split
 *   between the two.
 * - Web: `window.localStorage`, under the same keys and in the same format AsyncStorage's web build
 *   used (it is a thin wrapper over it), so saved data and the end-to-end tests that seed or read
 *   `localStorage` keep working. A write lands at once, before a reload.
 * - Anywhere else (a build without the native module, a browser that blocks storage): nothing is
 *   synchronous, and {@link syncAsyncStorageAdapter} falls back to AsyncStorage.
 *
 * The module is imported without an extension so Metro picks `index.web.ts` on the web and
 * `index.ts` on iOS.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

import { isAvailable, VadeNative, type VadeNativeModule } from '../../modules/vade-native/src/index';

/** The native engine, or `null` where it isn't there (web, a build without the module). */
export const vadeNative: VadeNativeModule | null = isAvailable && VadeNative !== null ? VadeNative : null;

/** The part of `Storage` this module uses. */
type WebStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** `undefined` until first looked up. */
let webStorage: WebStorage | null | undefined;

/**
 * The page's `localStorage`, or `null` when there is none or the browser refuses access to it
 * (`SecurityError` with site data blocked). Looked up once; nothing is written to probe it.
 */
function localStorageOrNull(): WebStorage | null {
  if (webStorage !== undefined) return webStorage;
  webStorage = null;
  if (vadeNative !== null) return webStorage;
  try {
    if (typeof window === 'undefined' || typeof window.localStorage === 'undefined' || window.localStorage === null) {
      return webStorage;
    }
    const storage = window.localStorage;
    // Reading throws where storage is blocked, even though the object exists.
    storage.getItem('vade.sync-store.probe');
    webStorage = storage;
  } catch {
    webStorage = null;
  }
  return webStorage;
}

/** One synchronous backend: the native store or `localStorage`. */
type SyncBackend = {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
};

/** `undefined` until first looked up. */
let backendOnce: SyncBackend | null | undefined;

function syncBackend(): SyncBackend | null {
  if (backendOnce !== undefined) return backendOnce;
  const native = vadeNative;
  const storage = native === null ? localStorageOrNull() : null;
  backendOnce =
    native !== null
      ? {
          get: (key) => native.getStringSync(key),
          set: (key, value) => native.setStringSync(key, value),
          remove: (key) => native.removeSync(key),
        }
      : storage !== null
        ? {
            get: (key) => storage.getItem(key),
            set: (key, value) => storage.setItem(key, value),
            remove: (key) => storage.removeItem(key),
          }
        : null;
  return backendOnce;
}

/**
 * Whether the store can be read synchronously: on iOS with the native engine, or on the web with a
 * working `localStorage`. When it can, a `null` read means nothing (usable) is saved, not "unknown".
 */
export function isSyncStoreAvailable(): boolean {
  return syncBackend() !== null;
}

/** The saved string, or `null` when there is none, it can't be read or the store isn't synchronous. Never throws. */
export function getSyncString(key: string): string | null {
  try {
    return syncBackend()?.get(key) ?? null;
  } catch {
    return null;
  }
}

/**
 * Saves a string. A refused write (a full or blocked `localStorage`) is ignored, as the app ignores
 * a failed AsyncStorage write: the value just won't be there after a relaunch. Never throws.
 */
export function setSyncString(key: string, value: string): void {
  try {
    syncBackend()?.set(key, value);
  } catch {
    // Kept for this session only.
  }
}

/** Removes a saved string. Never throws. */
export function removeSyncString(key: string): void {
  try {
    syncBackend()?.remove(key);
  } catch {
    // Nothing to do: it stays saved.
  }
}

/**
 * AsyncStorage's `getItem`/`setItem`/`removeItem` over the synchronous store, for the data modules'
 * injected storage, falling back to AsyncStorage where there is none. Like AsyncStorage, a refused
 * read or write rejects (the data modules catch it and report a failed save as `false`), and the
 * value is read or written before the returned promise settles, so a web write is in
 * `localStorage` straight away.
 */
export const syncAsyncStorageAdapter: {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
} = {
  async getItem(key) {
    const backend = syncBackend();
    return backend === null ? AsyncStorage.getItem(key) : backend.get(key);
  },
  async setItem(key, value) {
    const backend = syncBackend();
    if (backend === null) return AsyncStorage.setItem(key, value);
    backend.set(key, value);
  },
  async removeItem(key) {
    const backend = syncBackend();
    if (backend === null) return AsyncStorage.removeItem(key);
    backend.remove(key);
  },
};
