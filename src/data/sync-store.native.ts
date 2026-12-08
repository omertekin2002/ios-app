/**
 * The iOS build of `sync-store.ts`: the app's key-value store, readable synchronously so the first
 * frame can show saved data, served only by `VadeNative`'s in-memory store (filled at launch,
 * written to disk in the background, and already holding every value the app saved with
 * AsyncStorage before).
 *
 * It exports exactly what `sync-store.ts` does, with the same types (checked below), but never
 * imports AsyncStorage: the iOS build doesn't link AsyncStorage's native module, and its JavaScript
 * throws as soon as it is imported without it. Where the native module is missing (a build without
 * `modules/vade-native`), nothing is saved: reads give `null` and writes do nothing.
 *
 * Metro picks this file over `sync-store.ts` on iOS only for an import without an extension
 * (`'../data/sync-store'`); `'../data/sync-store.ts'` always resolves to `sync-store.ts`.
 */

import { isAvailable, VadeNative, type VadeNativeModule } from '../../modules/vade-native/src/index';

/** The native engine, or `null` where it isn't there (a build without the module). */
export const vadeNative: VadeNativeModule | null = isAvailable && VadeNative !== null ? VadeNative : null;

/**
 * Whether the store can be read synchronously: whenever the native engine is there. When it can, a
 * `null` read means nothing (usable) is saved, not "unknown".
 */
export function isSyncStoreAvailable(): boolean {
  return vadeNative !== null;
}

/** The saved string, or `null` when there is none, it can't be read or the store isn't there. Never throws. */
export function getSyncString(key: string): string | null {
  try {
    return vadeNative?.getStringSync(key) ?? null;
  } catch {
    return null;
  }
}

/** Saves a string (in memory at once, on disk in the background). Never throws. */
export function setSyncString(key: string, value: string): void {
  try {
    vadeNative?.setStringSync(key, value);
  } catch {
    // Kept for this session only.
  }
}

/** Removes a saved string. Never throws. */
export function removeSyncString(key: string): void {
  try {
    vadeNative?.removeSync(key);
  } catch {
    // Nothing to do: it stays saved.
  }
}

/**
 * AsyncStorage's `getItem`/`setItem`/`removeItem` over the native store, for the data modules'
 * injected storage. As in `sync-store.ts`, a refused read or write rejects (the data modules catch
 * it and report a failed save as `false`), and the value is read or written before the returned
 * promise settles. Without the native store, `getItem` resolves `null` and the writes do nothing.
 */
export const syncAsyncStorageAdapter: {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
} = {
  async getItem(key) {
    return vadeNative === null ? null : vadeNative.getStringSync(key);
  },
  async setItem(key, value) {
    vadeNative?.setStringSync(key, value);
  },
  async removeItem(key) {
    vadeNative?.removeSync(key);
  },
};

// Compile-time only (erased from the bundle): this module's exports have exactly the names and
// types of `sync-store.ts`'s, so the two builds stay interchangeable.
type SameType<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Assert<T extends true> = T;
type ExportsMatch = Assert<
  SameType<typeof import('./sync-store.native.ts'), typeof import('./sync-store.ts')>
>;
