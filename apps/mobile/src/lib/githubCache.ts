import {
  type GithubInstallations,
  type GithubStatus,
  githubInstallationsOf,
  githubStatusOf,
} from "../../../../packages/platform-client/src/github.ts";

type MobileGithubCacheEntry = {
  status: GithubStatus;
  installs: GithubInstallations | null;
  updatedAt: number;
};

const memory = new Map<string, MobileGithubCacheEntry>();

export function readMobileGithubCache(workspace: string): MobileGithubCacheEntry | null {
  const id = workspace.trim();
  return id ? (memory.get(id) ?? null) : null;
}

export function writeMobileGithubCache(
  workspace: string,
  next: { status: GithubStatus; installs: GithubInstallations | null; updatedAt?: number },
): MobileGithubCacheEntry | null {
  const id = workspace.trim();
  if (!id) return null;
  try {
    const entry: MobileGithubCacheEntry = {
      status: githubStatusOf(next.status),
      installs: next.installs ? githubInstallationsOf(next.installs) : null,
      updatedAt: next.updatedAt ?? Date.now(),
    };
    memory.set(id, entry);
    return entry;
  } catch {
    return null;
  }
}

export function deleteMobileGithubCache(workspace: string): void {
  const id = workspace.trim();
  if (id) memory.delete(id);
}

export function clearMobileGithubCache(): void {
  memory.clear();
}
