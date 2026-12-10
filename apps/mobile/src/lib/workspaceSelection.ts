import { readCompatStorage } from "../../../../packages/ui/src/lib/legacyCompat.ts";

/**
 * Pure active-workspace selection logic shared by `WorkspacesProvider` and unit tests.
 * Keeps the user's persisted preference distinct from transient fallback picks so slow
 * storage reads or partial host arrivals never reset the app back to the first workspace.
 */
export function resolveActiveWorkspace<T extends { id: string }>(
  groups: readonly T[],
  preferredId: string | null,
  currentId: string | null,
): T | null {
  if (preferredId) {
    const preferred = groups.find((group) => group.id === preferredId);
    if (preferred) return preferred;
  }
  if (currentId) {
    const current = groups.find((group) => group.id === currentId);
    if (current) return current;
  }
  return groups[0] ?? null;
}

/**
 * Reads a persisted preference synchronously when `localStorage` is available (web),
 * eliminating the mount race where an initial refresh runs before async `store.get` settles.
 */
export function readSyncStoredValue(key: string): string | null {
  try {
    if (typeof globalThis.localStorage !== "undefined") {
      return readCompatStorage(globalThis.localStorage, key);
    }
  } catch {
    // Ignore storage access errors in restricted contexts.
  }
  return null;
}
