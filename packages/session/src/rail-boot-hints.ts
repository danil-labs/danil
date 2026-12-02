export const BOOT_WORKSPACES_KEY = "harness.layout.rail.workspaces";
export const BOOT_PROJECTS_KEY = "harness.layout.rail.projects";
export const BOOT_RAIL_LAYOUT_KEY = "harness.layout.sidebar.rail.layout";

const MAX_BOOT_SLOTS = 12;

function clampCount(value: unknown, max: number = MAX_BOOT_SLOTS): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(max, Math.floor(value)));
}

function sanitizeGroupSizes(raw: unknown): number[] {
  if (typeof raw === "number") {
    const n = clampCount(raw);
    return n > 0 ? [n] : [];
  }
  if (!Array.isArray(raw)) return [];
  const out: number[] = [];
  let total = 0;
  for (const entry of raw) {
    if (total >= MAX_BOOT_SLOTS) break;
    const n = clampCount(entry, MAX_BOOT_SLOTS - total);
    if (n > 0) {
      out.push(n);
      total += n;
    }
  }
  return out;
}

function readJson(key: string): unknown {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota or sandbox access errors; boot hints are best-effort.
  }
}

/** Reads persisted per-organization workspace tile counts used for zero-shift boot skeletons. */
export function readBootWorkspaceGroups(): number[] {
  return sanitizeGroupSizes(readJson(BOOT_WORKSPACES_KEY));
}

export type BootRailGroupState = {
  available: readonly unknown[] | null;
  added: ReadonlySet<string> | null;
  settled?: boolean;
};

/** Returns true while a workspace session group has not finished loading its catalog and added set. */
export function isRailGroupPending(group: BootRailGroupState): boolean {
  if (group.settled === true) return false;
  if (group.settled === false) return true;
  return group.available === null || group.added === null;
}

/** Persists visible workspace counts per organization for smooth subsequent boot skeletons. */
export function writeBootWorkspaceGroups(groupSizes: readonly number[]): void {
  writeJson(BOOT_WORKSPACES_KEY, sanitizeGroupSizes(groupSizes));
}

type StoredProjectsHint = {
  last?: number;
  byWorkspace?: Record<string, number>;
};

function readStoredProjectsHint(): StoredProjectsHint {
  const raw = readJson(BOOT_PROJECTS_KEY);
  if (typeof raw === "number") {
    const last = clampCount(raw);
    return { last, byWorkspace: {} };
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const obj = raw as Record<string, unknown>;
  const byWorkspace: Record<string, number> = {};
  if (obj.byWorkspace && typeof obj.byWorkspace === "object" && !Array.isArray(obj.byWorkspace)) {
    for (const [k, v] of Object.entries(obj.byWorkspace as Record<string, unknown>)) {
      if (k) byWorkspace[k] = clampCount(v);
    }
  }
  const last = typeof obj.last === "number" ? clampCount(obj.last) : undefined;
  return { ...(last !== undefined ? { last } : {}), byWorkspace };
}

/** Reads expected Proyecto row count so initial render can reserve exact vertical space. */
export function readBootProjectsCount(workspaceId?: string | null): number {
  const hint = readStoredProjectsHint();
  if (workspaceId && hint.byWorkspace && workspaceId in hint.byWorkspace) {
    return clampCount(hint.byWorkspace[workspaceId]);
  }
  if (!workspaceId && hint.last !== undefined) {
    return clampCount(hint.last);
  }
  return 0;
}

/** Persists Proyecto count for a workspace and updates the last-seen count for early boot. */
export function writeBootProjectsCount(workspaceId: string, count: number): void {
  if (!workspaceId) return;
  const clamped = clampCount(count);
  const hint = readStoredProjectsHint();
  const next: StoredProjectsHint = {
    last: clamped,
    byWorkspace: {
      ...(hint.byWorkspace ?? {}),
      [workspaceId]: clamped,
    },
  };
  writeJson(BOOT_PROJECTS_KEY, next);
}

/** Reads initial rail section collapsed flags matching CORE_RAIL_SECTIONS defaults. */
export function readBootRailCollapsed(): { agents: boolean; projects: boolean; tasks: boolean } {
  const raw = readJson(BOOT_RAIL_LAYOUT_KEY);
  const collapsed =
    raw && typeof raw === "object" && !Array.isArray(raw) && typeof (raw as Record<string, unknown>).collapsed === "object" && (raw as Record<string, unknown>).collapsed !== null
      ? ((raw as Record<string, unknown>).collapsed as Record<string, unknown>)
      : {};
  return {
    agents: typeof collapsed.agents === "boolean" ? collapsed.agents : true,
    projects: typeof collapsed.projects === "boolean" ? collapsed.projects : true,
    tasks: typeof collapsed.tasks === "boolean" ? collapsed.tasks : false,
  };
}

export type BootWorkspaceNameGroup = {
  context_id: string;
  org_name?: string | null;
  available: readonly { id: string; name: string }[] | null;
  free?: { id: string; name: string };
  settled?: boolean;
};

/** Resolves a readable workspace name without flashing org_name (e.g. "Danil") or raw ids while booting. */
export function pickActiveWorkspaceName(
  groups: readonly BootWorkspaceNameGroup[] | null | undefined,
  engineWorkspaceId: string | null | undefined,
  engineName?: string | null,
  contextId: string | null = null,
): string | null {
  const isReadable = (candidate: string | null | undefined) => {
    const trimmed = candidate?.trim();
    return Boolean(trimmed && (!engineWorkspaceId || trimmed !== engineWorkspaceId));
  };
  if (!engineWorkspaceId) {
    return isReadable(engineName) ? engineName!.trim() : null;
  }
  const list = groups ?? [];
  const activeGroup =
    (contextId ? list.find((g) => g.context_id === contextId) : undefined) ??
    list.find((g) => g.available?.some((w) => w.id === engineWorkspaceId));
  const match = activeGroup?.available?.find((w) => w.id === engineWorkspaceId);
  if (isReadable(match?.name)) return match!.name.trim();
  const free = activeGroup?.free;
  if (free?.id === engineWorkspaceId && isReadable(free.name)) {
    return free.name.trim();
  }
  if (isReadable(engineName)) return engineName!.trim();
  // Never flash org_name (e.g. "Danil") or raw workspace ids while session/catalog data is still loading.
  if (groups === null || groups === undefined) return null;
  if (activeGroup && activeGroup.settled !== true) return null;
  const orgName = activeGroup?.org_name?.trim();
  if (orgName) return orgName;
  if (list.length > 0 && list.some((g) => g.settled !== true)) return null;
  return match?.name?.trim() || engineName?.trim() || null;
}
