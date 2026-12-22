/**
 * Non-secret stale-while-revalidate UI cache for the GitHub account connection
 * shown in Git Control, strictly keyed by `(person_id, organization_id)`.
 *
 * Only sanitized display metadata (`GithubStatus` + `GithubInstallations` via
 * `githubStatusOf` / `githubInstallationsOf`) is stored—never tokens or secrets,
 * and never under a global or workspace-only key.
 * Persisted keys share the `danil.web.` prefix so `clearSessionCopies` removes them.
 */
import {
  type GithubInstallations,
  type GithubStatus,
  githubInstallationsOf,
  githubStatusOf,
} from "../../../../platform-client/src/github.ts";
import { githubScopeKey, type GithubSessionScope } from "../../../../session/src/github-account.ts";
import { onWebCachesCleared } from "../../../../session/src/session-storage.ts";

export const GITHUB_ACCOUNT_CACHE_PREFIX = "danil.web.github-account.v2.";
const LEGACY_GITHUB_ACCOUNT_CACHE_PREFIX = "danil.web.github-account.v1.";

export type GithubAccountCacheScope = GithubSessionScope;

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

const keyOf = (scopeId: string) => `${GITHUB_ACCOUNT_CACHE_PREFIX}${scopeId}`;

export function githubAccountCacheKey(scope: GithubAccountCacheScope | null | undefined): string | null {
  return githubScopeKey(scope);
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function sanitizeEntry(raw: unknown, expectedOrgId: string): GithubAccountCacheEntry | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as { status?: unknown; installs?: unknown; updatedAt?: unknown };
  if (typeof record.updatedAt !== "number" || !Number.isFinite(record.updatedAt)) return null;
  try {
    const status = githubStatusOf(record.status);
    if (status.organization_id && status.organization_id !== expectedOrgId) return null;
    let installs: GithubInstallations | null = null;
    if (record.installs !== null && record.installs !== undefined) {
      installs = githubInstallationsOf(record.installs);
    }
    return { status, installs, updatedAt: record.updatedAt };
  } catch {
    return null;
  }
}

/** Reads the cached non-secret GitHub snapshot for `(personId, organizationId)`, or `null` on miss/corrupt/mismatch. */
export function readGithubAccountCache(
  scope: GithubAccountCacheScope | null | undefined,
  storage?: StorageLike | null,
): GithubAccountCacheEntry | null {
  const id = githubAccountCacheKey(scope);
  if (!id || !scope) return null;
  const expectedOrgId = scope.organizationId.trim();
  const useDefault = storage === undefined;
  if (useDefault) {
    const hit = memory.get(id);
    if (hit) {
      if (hit.status.organization_id && hit.status.organization_id !== expectedOrgId) {
        memory.delete(id);
        return null;
      }
      return hit;
    }
  }
  const store = useDefault ? defaultStorage() : storage;
  if (!store) return null;
  try {
    const raw = store.getItem(keyOf(id));
    if (raw === null) return null;
    const entry = sanitizeEntry(JSON.parse(raw), expectedOrgId);
    if (!entry) return null;
    if (useDefault) memory.set(id, entry);
    return entry;
  } catch {
    return null;
  }
}

/** Saves only sanitized non-secret UI metadata for `(personId, organizationId)` into memory and `localStorage`. */
export function writeGithubAccountCache(
  scope: GithubAccountCacheScope | null | undefined,
  next: { status: GithubStatus; installs: GithubInstallations | null; updatedAt?: number },
  storage?: StorageLike | null,
): GithubAccountCacheEntry | null {
  const id = githubAccountCacheKey(scope);
  if (!id || !scope) return null;
  const expectedOrgId = scope.organizationId.trim();
  const entry = sanitizeEntry(
    { status: next.status, installs: next.installs, updatedAt: next.updatedAt ?? Date.now() },
    expectedOrgId,
  );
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

/** Removes the cached entry strictly for `(personId, organizationId)` without touching other organizations. */
export function deleteGithubAccountCache(
  scope: GithubAccountCacheScope | null | undefined,
  storage?: StorageLike | null,
): void {
  const id = githubAccountCacheKey(scope);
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
      if (
        key !== null &&
        (key.startsWith(GITHUB_ACCOUNT_CACHE_PREFIX) || key.startsWith(LEGACY_GITHUB_ACCOUNT_CACHE_PREFIX))
      ) {
        keys.push(key);
      }
    }
    for (const key of keys) store.removeItem(key);
  } catch {
    // Storage may be unavailable.
  }
}
