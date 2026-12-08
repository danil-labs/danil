import type { StorageLike } from "@danil/fleet";
import { clearComposerCatalogCache, clearComposerCatalogScope } from "./composer-cache";
import { store } from "./store";
import {
  SLICE_KEY_PREFIX,
  clearAllSliceStorageWith,
  clearSliceStorageWith,
  createSliceStorage,
  type SliceStoreBackend,
} from "./sliceStorageCore";

export { SLICE_KEY_PREFIX, type SliceStoreBackend };

export function clearSliceStorage(scope?: string | null, backend: SliceStoreBackend = store): Promise<void> {
  if (scope) clearComposerCatalogScope(scope);
  return clearSliceStorageWith(backend, scope);
}

export function clearAllSliceStorage(backend: SliceStoreBackend = store): Promise<void> {
  clearComposerCatalogCache();
  return clearAllSliceStorageWith(backend, backend === store);
}

export function sliceStorage(scope?: string | null, backend: SliceStoreBackend = store): Promise<StorageLike> {
  return createSliceStorage(backend, scope);
}
