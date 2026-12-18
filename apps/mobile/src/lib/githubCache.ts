import {
  type GithubAccountList,
  type GithubInstallations,
  type GithubStatus,
  type GithubWorkspaceBinding,
  githubAccountsOf,
  githubInstallationsOf,
  githubStatusOf,
  githubWorkspaceBindingOf,
} from "../../../../packages/platform-client/src/github.ts";

export type MobileGithubCacheEntry = {
  status: GithubStatus;
  installs: GithubInstallations | null;
  /** El pool de la organización y la cuenta de este workspace; `null` si el borde no los sirve. */
  accounts: GithubAccountList | null;
  binding: GithubWorkspaceBinding | null;
  updatedAt: number;
};

const memory = new Map<string, MobileGithubCacheEntry>();

/** Clave estricta `(personId, orgId, workspace)`; `null` si falta alguno para evitar caché global o entre personas. */
export function mobileGithubCacheKey(
  personId: string | null | undefined,
  orgId: string | null | undefined,
  workspace: string | null | undefined,
): string | null {
  const person = personId?.trim();
  const org = orgId?.trim();
  const ws = workspace?.trim();
  if (!person || !org || !ws) return null;
  return `${encodeURIComponent(person)}::${encodeURIComponent(org)}::${encodeURIComponent(ws)}`;
}

export function readMobileGithubCache(
  personId: string | null | undefined,
  orgId: string | null | undefined,
  workspace: string | null | undefined,
): MobileGithubCacheEntry | null {
  const key = mobileGithubCacheKey(personId, orgId, workspace);
  if (!key || !orgId) return null;
  const hit = memory.get(key) ?? null;
  if (hit?.status.organization_id && hit.status.organization_id !== orgId.trim()) {
    memory.delete(key);
    return null;
  }
  return hit;
}

export function writeMobileGithubCache(
  personId: string | null | undefined,
  orgId: string | null | undefined,
  workspace: string | null | undefined,
  next: {
    status: GithubStatus;
    installs: GithubInstallations | null;
    accounts?: GithubAccountList | null;
    binding?: GithubWorkspaceBinding | null;
    updatedAt?: number;
  },
): MobileGithubCacheEntry | null {
  const key = mobileGithubCacheKey(personId, orgId, workspace);
  if (!key || !orgId) return null;
  try {
    const status = githubStatusOf(next.status);
    if (status.organization_id && status.organization_id !== orgId.trim()) return null;
    const entry: MobileGithubCacheEntry = {
      status,
      installs: next.installs ? githubInstallationsOf(next.installs) : null,
      accounts: next.accounts ? githubAccountsOf(next.accounts) : null,
      binding: next.binding ? githubWorkspaceBindingOf(next.binding) : null,
      updatedAt: next.updatedAt ?? Date.now(),
    };
    memory.set(key, entry);
    return entry;
  } catch {
    return null;
  }
}

export function deleteMobileGithubCache(
  personId: string | null | undefined,
  orgId: string | null | undefined,
  workspace: string | null | undefined,
): void {
  const key = mobileGithubCacheKey(personId, orgId, workspace);
  if (key) memory.delete(key);
}

/** Invalida únicamente las entradas cacheadas de `(personId, orgId)`, sin tocar otras personas ni organizaciones. */
export function deleteMobileGithubCacheForOrg(
  personId: string | null | undefined,
  orgId: string | null | undefined,
): void {
  const person = personId?.trim();
  const org = orgId?.trim();
  if (!person || !org) return;
  const prefix = `${encodeURIComponent(person)}::${encodeURIComponent(org)}::`;
  for (const key of [...memory.keys()]) {
    if (key.startsWith(prefix)) memory.delete(key);
  }
}

export function clearMobileGithubCache(): void {
  memory.clear();
}
