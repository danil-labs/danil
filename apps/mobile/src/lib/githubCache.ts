import {
  type GithubInstallations,
  type GithubStatus,
  githubInstallationsOf,
  githubStatusOf,
} from "../../../../packages/platform-client/src/github.ts";

export type MobileGithubCacheEntry = {
  status: GithubStatus;
  installs: GithubInstallations | null;
  updatedAt: number;
};

const memory = new Map<string, MobileGithubCacheEntry>();

/** Clave estricta `(orgId, workspace)`; `null` si falta alguno para evitar caché global. */
export function mobileGithubCacheKey(orgId: string | null | undefined, workspace: string | null | undefined): string | null {
  const org = orgId?.trim();
  const ws = workspace?.trim();
  if (!org || !ws) return null;
  return `${encodeURIComponent(org)}::${encodeURIComponent(ws)}`;
}

export function readMobileGithubCache(orgId: string | null | undefined, workspace: string | null | undefined): MobileGithubCacheEntry | null {
  const key = mobileGithubCacheKey(orgId, workspace);
  if (!key || !orgId) return null;
  const hit = memory.get(key) ?? null;
  if (hit?.status.organization_id && hit.status.organization_id !== orgId.trim()) {
    memory.delete(key);
    return null;
  }
  return hit;
}

export function writeMobileGithubCache(
  orgId: string | null | undefined,
  workspace: string | null | undefined,
  next: { status: GithubStatus; installs: GithubInstallations | null; updatedAt?: number },
): MobileGithubCacheEntry | null {
  const key = mobileGithubCacheKey(orgId, workspace);
  if (!key || !orgId) return null;
  try {
    const status = githubStatusOf(next.status);
    if (status.organization_id && status.organization_id !== orgId.trim()) return null;
    const entry: MobileGithubCacheEntry = {
      status,
      installs: next.installs ? githubInstallationsOf(next.installs) : null,
      updatedAt: next.updatedAt ?? Date.now(),
    };
    memory.set(key, entry);
    return entry;
  } catch {
    return null;
  }
}

export function deleteMobileGithubCache(orgId: string | null | undefined, workspace: string | null | undefined): void {
  const key = mobileGithubCacheKey(orgId, workspace);
  if (key) memory.delete(key);
}

/** Invalida únicamente las entradas cacheadas de `orgId`, sin tocar otras organizaciones. */
export function deleteMobileGithubCacheForOrg(orgId: string | null | undefined): void {
  const org = orgId?.trim();
  if (!org) return;
  const prefix = `${encodeURIComponent(org)}::`;
  for (const key of [...memory.keys()]) {
    if (key.startsWith(prefix)) memory.delete(key);
  }
}

export function clearMobileGithubCache(): void {
  memory.clear();
}
