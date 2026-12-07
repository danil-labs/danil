/**
 * Non-secret stale-while-revalidate UI cache for the GitHub account connection
 * shown in Git Control, keyed by workspace scope.
 *
 * Only sanitized display metadata (`GithubStatus` + `GithubInstallations` via
 * `githubStatusOf` / `githubInstallationsOf`) is stored—never tokens or secrets.
 * Persisted keys share the `danil.web.` prefix so `clearWebCaches` removes them.
 */
import {
  type GithubInstallations,
  type GithubStatus,
  githubInstallationsOf,
  githubStatusOf,
} from "../../../../platform-client/src/github.ts";
import { onWebCachesCleared } from "../../../../session/src/session-storage.ts";

export const GITHUB_ACCOUNT_CACHE_PREFIX = "danil.web.github-account.v1.";

type GithubAccountCacheEntry = {
  status: GithubStatus;
  installs: GithubInstallations | null;
  updatedAt: number;
};

type StorageLike = Pick<Storage, "length" | "key" | "getItem" | "setItem" | "removeItem">;

const memory = new Map<string, GithubAccountCacheEntry>();

onWebCachesCleared(() => {
  memory.clear();
});

const keyOf = (scope: string) => `${GITHUB_ACCOUNT_CACHE_PREFIX}${scope}`;

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function sanitizeEntry(raw: unknown): GithubAccountCacheEntry | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as { status?: unknown; installs?: unknown; updatedAt?: unknown };
  if (typeof record.updatedAt !== "number" || !Number.isFinite(record.updatedAt)) return null;
  try {
    const status = githubStatusOf(record.status);
    let installs: GithubInstallations | null = null;
    if (record.installs !== null && record.installs !== undefined) {
      installs = githubInstallationsOf(record.installs);
    }
    return { status, installs, updatedAt: record.updatedAt };
  } catch {
    return null;
  }
}

/** Reads the cached non-secret GitHub snapshot for `scope`, or `null` on miss/corrupt/unavailable storage. */
export function readGithubAccountCache(scope: string, storage?: StorageLike | null): GithubAccountCacheEntry | null {
  const id = scope.trim();
  if (!id) return null;
  const useDefault = storage === undefined;
  if (useDefault) {
    const hit = memory.get(id);
    if (hit) return hit;
  }
  const store = useDefault ? defaultStorage() : storage;
  if (!store) return null;
  try {
    const raw = store.getItem(keyOf(id));
    if (raw === null) return null;
    const entry = sanitizeEntry(JSON.parse(raw));
    if (!entry) return null;
    if (useDefault) memory.set(id, entry);
    return entry;
  } catch {
    return null;
  }
}

/** Saves only sanitized non-secret UI metadata for `scope` into memory and `localStorage`. */
export function writeGithubAccountCache(
  scope: string,
  next: { status: GithubStatus; installs: GithubInstallations | null; updatedAt?: number },
  storage?: StorageLike | null,
): GithubAccountCacheEntry | null {
  const id = scope.trim();
  if (!id) return null;
  const entry = sanitizeEntry({ status: next.status, installs: next.installs, updatedAt: next.updatedAt ?? Date.now() });
  if (!entry) return null;
  const useDefault = storage === undefined;
  if (useDefault) memory.set(id, entry);
  const store = useDefault ? defaultStorage() : storage;
  if (store) {
    try {
      store.setItem(keyOf(id), JSON.stringify(entry));
    } catch {
      // Storage may be disabled or full (private mode, quota exceeded); in-memory cache still works.
    }
  }
  return entry;
}

/** Removes the cached entry for `scope` (e.g., on disconnect or when signed out). */
export function deleteGithubAccountCache(scope: string, storage?: StorageLike | null): void {
  const id = scope.trim();
  if (!id) return;
  const useDefault = storage === undefined;
  if (useDefault) memory.delete(id);
  const store = useDefault ? defaultStorage() : storage;
  if (store) {
    try {
      store.removeItem(keyOf(id));
    } catch {
      // Storage may be unavailable.
    }
  }
}

/** Clears all cached GitHub account snapshots from memory and storage (e.g., on sign out). */
export function clearGithubAccountCache(storage?: StorageLike | null): void {
  const useDefault = storage === undefined;
  if (useDefault) memory.clear();
  const store = useDefault ? defaultStorage() : storage;
  if (!store) return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i);
      if (key !== null && key.startsWith(GITHUB_ACCOUNT_CACHE_PREFIX)) keys.push(key);
    }
    for (const key of keys) store.removeItem(key);
  } catch {
    // Storage may be unavailable.
  }
}
