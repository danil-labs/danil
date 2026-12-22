import { writeSessionCopy } from "../../ui/src/lib/session-copies.ts";

export const BOOT_WORKSPACES_KEY = "harness.layout.rail.workspaces";
export const BOOT_PROJECTS_KEY = "harness.layout.rail.projects";
export const BOOT_AGENTS_KEY = "harness.layout.rail.agents";
export const BOOT_USAGE_KEY = "harness.layout.rail.usage";
export const BOOT_RAIL_LAYOUT_KEY = "harness.layout.sidebar.rail.layout";

/** Canonical presentation order for external AI providers in the bottom sidebar bar (after Danil Credits). */
export const SIDEBAR_PROVIDER_ORDER = [
  "claude",
  "codex",
  "antigravity",
  "grok",
  "opencode",
  "zcode",
] as const;

const SIDEBAR_PROVIDER_RANK: Readonly<Record<string, number>> = Object.fromEntries(
  SIDEBAR_PROVIDER_ORDER.map((id, index) => [id, index]),
);

const MAX_BOOT_SLOTS = 12;
const MAX_AGENT_PILLS = 4;
const MAX_USAGE_PROVIDERS = 16;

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
    writeSessionCopy(key, JSON.stringify(value));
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

export type BootWorkspacePersistGroup = BootRailGroupState & {
  org: string;
  context_id: string;
  empty_reason?: string | null;
  available: readonly { id: string }[] | null;
};

/**
 * Computes exact per-organization workspace tile counts to persist for the next boot skeleton.
 * Returns `null` when session groups or catalogs are empty, still settling, or degraded so a
 * previously saved count in `localStorage` is never overwritten with empty data mid-boot.
 */
export function resolveBootWorkspaceGroupSizes(
  groups: readonly BootWorkspacePersistGroup[] | null | undefined,
  options: {
    openWorkspaceId: string | null;
    activeContextId: string | null;
    isHidden: (workspaceId: string, contextId: string) => boolean;
    workspaceLoading: boolean;
    visibleCount: number;
    catalogSettled?: boolean;
  },
): number[] | null {
  if (!groups || groups.length === 0) return null;
  if (options.catalogSettled === false) return null;
  if (groups.some(isRailGroupPending)) return null;
  if (groups.some((group) => group.available === null && !group.empty_reason)) return null;
  if (options.visibleCount === 0 && options.workspaceLoading) return null;

  const sizes = new Map<string, Set<string>>();
  for (const group of groups) {
    const ids = sizes.get(group.org) ?? new Set<string>();
    for (const row of group.available ?? []) {
      if (options.isHidden(row.id, group.context_id)) continue;
      if (group.added?.has(row.id) || (options.openWorkspaceId === row.id && options.activeContextId === group.context_id)) {
        ids.add(`${group.context_id}\0${row.id}`);
      }
    }
    if (ids.size > 0) sizes.set(group.org, ids);
  }
  return [...sizes.values()].map((s) => s.size);
}

type StoredWorkspaceCountHint = {
  last?: number;
  byWorkspace?: Record<string, number>;
};

function readStoredWorkspaceCountHint(key: string, maxCount: number): StoredWorkspaceCountHint {
  const raw = readJson(key);
  if (typeof raw === "number") {
    const last = clampCount(raw, maxCount);
    return { last, byWorkspace: {} };
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const obj = raw as Record<string, unknown>;
  const byWorkspace: Record<string, number> = {};
  if (obj.byWorkspace && typeof obj.byWorkspace === "object" && !Array.isArray(obj.byWorkspace)) {
    for (const [k, v] of Object.entries(obj.byWorkspace as Record<string, unknown>)) {
      if (k) byWorkspace[k] = clampCount(v, maxCount);
    }
  }
  const last = typeof obj.last === "number" ? clampCount(obj.last, maxCount) : undefined;
  return { ...(last !== undefined ? { last } : {}), byWorkspace };
}

function readBootWorkspaceCount(key: string, maxCount: number, workspaceId?: string | null): number {
  const hint = readStoredWorkspaceCountHint(key, maxCount);
  if (workspaceId && hint.byWorkspace && workspaceId in hint.byWorkspace) {
    return clampCount(hint.byWorkspace[workspaceId], maxCount);
  }
  if (!workspaceId && hint.last !== undefined) {
    return clampCount(hint.last, maxCount);
  }
  return 0;
}

function writeBootWorkspaceCount(key: string, maxCount: number, workspaceId: string, count: number): void {
  if (!workspaceId) return;
  const clamped = clampCount(count, maxCount);
  const hint = readStoredWorkspaceCountHint(key, maxCount);
  const next: StoredWorkspaceCountHint = {
    last: clamped,
    byWorkspace: {
      ...(hint.byWorkspace ?? {}),
      [workspaceId]: clamped,
    },
  };
  writeJson(key, next);
}

/** Reads expected Proyecto row count so initial render can reserve exact vertical space. */
export function readBootProjectsCount(workspaceId?: string | null): number {
  return readBootWorkspaceCount(BOOT_PROJECTS_KEY, MAX_BOOT_SLOTS, workspaceId);
}

/** Persists Proyecto count for a workspace and updates the last-seen count for early boot. */
export function writeBootProjectsCount(workspaceId: string, count: number): void {
  writeBootWorkspaceCount(BOOT_PROJECTS_KEY, MAX_BOOT_SLOTS, workspaceId, count);
}

/** Reads expected collapsed Danil Bots avatar count so initial render can show skeleton pills. */
export function readBootAgentsCount(workspaceId?: string | null): number {
  return readBootWorkspaceCount(BOOT_AGENTS_KEY, MAX_AGENT_PILLS, workspaceId);
}

/** Persists collapsed Danil Bots avatar count for a workspace and updates early boot hint. */
export function writeBootAgentsCount(workspaceId: string, count: number): void {
  writeBootWorkspaceCount(BOOT_AGENTS_KEY, MAX_AGENT_PILLS, workspaceId, count);
}

/** Reads initial rail section collapsed flags matching CORE_RAIL_SECTIONS defaults (agents always collapsed on boot). */
export function readBootRailCollapsed(): { agents: boolean; projects: boolean; tasks: boolean } {
  const raw = readJson(BOOT_RAIL_LAYOUT_KEY);
  const collapsed =
    raw && typeof raw === "object" && !Array.isArray(raw) && typeof (raw as Record<string, unknown>).collapsed === "object" && (raw as Record<string, unknown>).collapsed !== null
      ? ((raw as Record<string, unknown>).collapsed as Record<string, unknown>)
      : {};
  return {
    agents: true,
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

export type BootProviderUsage = {
  id: string;
  label?: string;
  connected: boolean;
  remaining: number | null;
  resetsAt?: number | null;
};

export type BootUsageSnapshot = {
  credits: number | null;
  providers: BootProviderUsage[];
};

type StoredUsageMap = {
  last?: BootUsageSnapshot;
  byWorkspace?: Record<string, BootUsageSnapshot>;
  byCreditsScope?: Record<string, number>;
};

/** Sorts AI providers into canonical sidebar order, with unknown ids sorted alphabetically afterward. */
export function sortSidebarProviders<T extends { id: string }>(providers: readonly T[]): T[] {
  return [...providers].sort((a, b) => {
    const ka = a.id.trim().toLowerCase();
    const kb = b.id.trim().toLowerCase();
    const ra = Object.prototype.hasOwnProperty.call(SIDEBAR_PROVIDER_RANK, ka) ? SIDEBAR_PROVIDER_RANK[ka] : Number.MAX_SAFE_INTEGER;
    const rb = Object.prototype.hasOwnProperty.call(SIDEBAR_PROVIDER_RANK, kb) ? SIDEBAR_PROVIDER_RANK[kb] : Number.MAX_SAFE_INTEGER;
    if (ra !== rb) return ra - rb;
    return a.id.localeCompare(b.id);
  });
}

/** Resolves cached quota percentage, resetting to 100 if the recorded reset timestamp has elapsed. */
export function resolveCachedRemaining(
  entry: Pick<BootProviderUsage, "remaining" | "resetsAt"> | null | undefined,
  now = Date.now(),
): number | null {
  if (!entry || typeof entry.remaining !== "number" || !Number.isFinite(entry.remaining)) {
    return null;
  }
  if (typeof entry.resetsAt === "number" && Number.isFinite(entry.resetsAt) && entry.resetsAt <= now) {
    return 100;
  }
  return Math.max(0, Math.min(100, Math.round(entry.remaining)));
}

function sanitizeCreditsValue(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function sanitizeUsageProviders(raw: unknown): BootProviderUsage[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: BootProviderUsage[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === "string" ? rec.id.trim() : "";
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const connected = Boolean(rec.connected);
    const label = typeof rec.label === "string" && rec.label.trim() ? rec.label.trim() : undefined;
    const rawRemaining = rec.remaining;
    const remaining =
      connected && typeof rawRemaining === "number" && Number.isFinite(rawRemaining)
        ? Math.max(0, Math.min(100, Math.round(rawRemaining)))
        : null;
    const rawResets = rec.resetsAt;
    const resetsAt =
      connected && typeof rawResets === "number" && Number.isFinite(rawResets) ? rawResets : null;
    out.push({
      id,
      ...(label ? { label } : {}),
      connected,
      remaining,
      resetsAt,
    });
    if (out.length >= MAX_USAGE_PROVIDERS) break;
  }
  return sortSidebarProviders(out);
}

function sanitizeUsageSnapshot(raw: unknown): BootUsageSnapshot | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  return {
    credits: sanitizeCreditsValue(rec.credits),
    providers: sanitizeUsageProviders(rec.providers),
  };
}

function readStoredUsageMap(): StoredUsageMap {
  const raw = readJson(BOOT_USAGE_KEY);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const obj = raw as Record<string, unknown>;
  const byWorkspace: Record<string, BootUsageSnapshot> = {};
  if (obj.byWorkspace && typeof obj.byWorkspace === "object" && !Array.isArray(obj.byWorkspace)) {
    for (const [k, v] of Object.entries(obj.byWorkspace as Record<string, unknown>)) {
      if (!k) continue;
      const snap = sanitizeUsageSnapshot(v);
      if (snap) byWorkspace[k] = snap;
    }
  }
  const byCreditsScope: Record<string, number> = {};
  if (obj.byCreditsScope && typeof obj.byCreditsScope === "object" && !Array.isArray(obj.byCreditsScope)) {
    for (const [k, v] of Object.entries(obj.byCreditsScope as Record<string, unknown>)) {
      if (!k) continue;
      const credits = sanitizeCreditsValue(v);
      if (credits !== null) byCreditsScope[k] = credits;
    }
  }
  const last = sanitizeUsageSnapshot(obj.last) ?? undefined;
  return { ...(last ? { last } : {}), byWorkspace, byCreditsScope };
}

/** Reads persisted organization/context-scoped Danil Credits balance; never falls back to another org. */
export function readBootCredits(scope?: string | null): number | null {
  if (!scope) return null;
  return readStoredUsageMap().byCreditsScope?.[scope] ?? null;
}

/** Persists Danil Credits balance keyed by organization/context scope without leaking across orgs. */
export function writeBootCredits(scope: string, credits: number | null): void {
  if (!scope || typeof localStorage === "undefined") return;
  const currentMap = readStoredUsageMap();
  const nextByScope: Record<string, number> = { ...(currentMap.byCreditsScope ?? {}) };
  const sanitized = sanitizeCreditsValue(credits);
  if (sanitized === null) delete nextByScope[scope];
  else nextByScope[scope] = sanitized;
  const next: StoredUsageMap = {
    ...(currentMap.last ? { last: currentMap.last } : {}),
    byWorkspace: currentMap.byWorkspace ?? {},
    byCreditsScope: nextByScope,
  };
  try {
    const serialized = JSON.stringify(next);
    if (localStorage.getItem(BOOT_USAGE_KEY) === serialized) return;
    writeSessionCopy(BOOT_USAGE_KEY, serialized);
  } catch {
    // Ignore storage quota or sandbox access errors; boot hints are best-effort.
  }
}

/** Reads persisted sidebar usage/credits snapshot for strict workspace isolation or early boot fallback. */
export function readBootUsageSnapshot(workspaceId?: string | null): BootUsageSnapshot | null {
  const map = readStoredUsageMap();
  if (workspaceId) {
    return map.byWorkspace?.[workspaceId] ?? null;
  }
  return map.last ?? null;
}

/** Merges and persists sidebar credits/providers consumption snapshot into localStorage if changed. */
export function writeBootUsageSnapshot(
  workspaceId: string,
  patch: { credits?: number | null; providers?: readonly BootProviderUsage[] },
): void {
  if (!workspaceId || typeof localStorage === "undefined") return;
  const currentMap = readStoredUsageMap();
  const prev = currentMap.byWorkspace?.[workspaceId] ?? { credits: null, providers: [] };
  const merged: BootUsageSnapshot = {
    credits: patch.credits !== undefined ? sanitizeCreditsValue(patch.credits) : prev.credits,
    providers: patch.providers !== undefined ? sanitizeUsageProviders(patch.providers) : prev.providers,
  };
  const next: StoredUsageMap = {
    last: merged,
    byWorkspace: {
      ...(currentMap.byWorkspace ?? {}),
      [workspaceId]: merged,
    },
    ...(currentMap.byCreditsScope ? { byCreditsScope: currentMap.byCreditsScope } : {}),
  };
  try {
    const serialized = JSON.stringify(next);
    if (localStorage.getItem(BOOT_USAGE_KEY) === serialized) return;
    writeSessionCopy(BOOT_USAGE_KEY, serialized);
  } catch {
    // Ignore storage quota or sandbox access errors; boot hints are best-effort.
  }
}
