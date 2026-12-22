import { writeSessionCopy } from "../../../../ui/src/lib/session-copies.ts";
import { nextDelay } from "../../../../platform-client/src/client.ts";
import {
  bareTaskRef,
  isValidWorkspaceProjectId,
  parseWorkspaceProjects,
  workspaceProjectsStorageKey,
  type CreateWorkspaceProjectInput,
  type UpdateWorkspaceProjectInput,
  type WorkspaceProject,
} from "../../../../platform-client/src/workspace-projects.ts";
import {
  normalizeProjectColor,
  normalizeProjectIcon,
  normalizeProjectIconImage,
} from "../../../../ui/src/projectIcons.ts";

export const PROJECTS_RETURN_COOLDOWN_MS = 30_000;
const PUSH_RETRY_BASE_MS = 5_000;
export const PUSH_RETRY_CEILING_MS = 60_000;
export const PUSH_RETRY_MAX_ATTEMPTS = 6;

function newProjectId(): string {
  const raw =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().replace(/-/g, "").slice(0, 12)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`.slice(0, 12);
  const padded = raw.length >= 8 ? raw : raw.padEnd(8, "0");
  return `prj_${padded}`;
}

export function readLocalWorkspaceProjects(workspaceId: string): WorkspaceProject[] {
  try {
    const raw = localStorage.getItem(workspaceProjectsStorageKey(workspaceId));
    if (!raw) return [];
    return parseWorkspaceProjects(JSON.parse(raw)) ?? [];
  } catch {
    return [];
  }
}

export function writeLocalWorkspaceProjects(workspaceId: string, items: WorkspaceProject[]): void {
  try {
    writeSessionCopy(workspaceProjectsStorageKey(workspaceId), JSON.stringify(items));
  } catch {
    // Storage quota or unavailable storage in sandboxed environments: keep in-memory state.
  }
}

export function normalizeCreateProjectInput(
  input: CreateWorkspaceProjectInput,
): CreateWorkspaceProjectInput {
  const machineId = input.machineId?.trim() || null;
  return {
    ...(isValidWorkspaceProjectId(input.id) ? { id: input.id.trim() } : {}),
    name: input.name.trim(),
    ...(input.description?.trim() ? { description: input.description.trim() } : {}),
    icon: normalizeProjectIcon(input.icon),
    color: normalizeProjectColor(input.color),
    iconImage: normalizeProjectIconImage(input.iconImage),
    folderIds: [...new Set(input.folderIds.filter(Boolean))],
    ...(machineId ? { machineId } : {}),
  };
}

export function buildCreatedProject(
  normalized: CreateWorkspaceProjectInput,
  remote: WorkspaceProject | null,
  timestamp: number,
): WorkspaceProject {
  const resolvedMachineId = normalized.machineId ?? remote?.machineId ?? null;
  if (remote) {
    return {
      ...remote,
      icon: normalizeProjectIcon(normalized.icon ?? remote.icon),
      color: normalizeProjectColor(normalized.color ?? remote.color),
      ...(normalized.iconImage || remote.iconImage
        ? { iconImage: normalized.iconImage ?? remote.iconImage ?? null }
        : {}),
      ...(resolvedMachineId ? { machineId: resolvedMachineId } : {}),
      folderIds: remote.folderIds.length ? remote.folderIds : normalized.folderIds,
      updatedAt: Math.max(timestamp, remote.updatedAt ?? 0),
    };
  }
  return {
    id: normalized.id ?? newProjectId(),
    name: normalized.name,
    ...(normalized.description ? { description: normalized.description } : {}),
    icon: normalizeProjectIcon(normalized.icon),
    color: normalizeProjectColor(normalized.color),
    ...(normalized.iconImage ? { iconImage: normalized.iconImage } : {}),
    ...(resolvedMachineId ? { machineId: resolvedMachineId } : {}),
    folderIds: normalized.folderIds,
    taskIds: [],
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

export function buildUpdatedProject(
  existing: WorkspaceProject,
  patch: UpdateWorkspaceProjectInput,
  timestamp: number,
): WorkspaceProject {
  const updated: WorkspaceProject = {
    ...existing,
    ...(patch.name?.trim() ? { name: patch.name.trim() } : {}),
    ...(patch.description !== undefined ? { description: patch.description } : {}),
    ...(patch.icon !== undefined ? { icon: normalizeProjectIcon(patch.icon) } : {}),
    ...(patch.color !== undefined ? { color: normalizeProjectColor(patch.color) } : {}),
    ...(patch.iconImage !== undefined
      ? { iconImage: normalizeProjectIconImage(patch.iconImage) }
      : {}),
    ...(patch.folderIds !== undefined
      ? { folderIds: [...new Set(patch.folderIds.filter(Boolean))] }
      : {}),
    ...(patch.machineId !== undefined ? { machineId: patch.machineId?.trim() || null } : {}),
    ...(patch.sessionId !== undefined ? { sessionId: patch.sessionId } : {}),
    ...(patch.sessionFolder !== undefined ? { sessionFolder: patch.sessionFolder } : {}),
    updatedAt: timestamp,
  };
  if (updated.sessionId && !updated.taskIds.includes(updated.sessionId)) {
    updated.taskIds = [...updated.taskIds, updated.sessionId];
  }
  return updated;
}

/** Coalesces focus and visibilitychange return refreshes with a minimum cooldown per workspace. */
export function createReturnCooldownGate(
  cooldownMs = PROJECTS_RETURN_COOLDOWN_MS,
  now: () => number = () => Date.now(),
) {
  const lastRefreshAt = new Map<string, number>();

  function mark(workspaceId: string): void {
    if (!workspaceId) return;
    lastRefreshAt.set(workspaceId, now());
  }

  function tryEnter(workspaceId: string, visible: boolean): boolean {
    if (!workspaceId || !visible) return false;
    const currentTime = now();
    const previous = lastRefreshAt.get(workspaceId);
    if (previous !== undefined && currentTime - previous < cooldownMs) return false;
    lastRefreshAt.set(workspaceId, currentTime);
    return true;
  }

  return { mark, tryEnter };
}

export type PushRetryState = {
  attempts: number;
  nextAttemptAt: number;
  terminal: boolean;
};

function extractHttpStatus(error: unknown): number | null {
  let current: unknown = error;
  for (let depth = 0; depth < 3 && current !== null && current !== undefined; depth++) {
    if (typeof current === "string") {
      const match = /\bHTTP\s+([45]\d\d)\b/i.exec(current) ?? /^\s*([45]\d\d)\b/.exec(current);
      return match ? Number(match[1]) : null;
    }
    if (typeof current !== "object") return null;
    const obj = current as { status?: unknown; message?: unknown; cause?: unknown; detail?: unknown };
    if (typeof obj.status === "number" && Number.isInteger(obj.status) && obj.status >= 100 && obj.status < 600) {
      return obj.status;
    }
    if (typeof obj.message === "string") {
      const match = /\bHTTP\s+([45]\d\d)\b/i.exec(obj.message) ?? /^\s*([45]\d\d)\b/.exec(obj.message);
      if (match) return Number(match[1]);
    }
    current = obj.cause ?? obj.detail;
  }
  return null;
}

export function isTerminalClientStatus(status: number | null): boolean {
  return status !== null && status >= 400 && status < 500 && status !== 401 && status !== 408 && status !== 429;
}

function extractRetryAfterMs(error: unknown): number | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 3 && current !== null && current !== undefined; depth++) {
    if (typeof current !== "object") return undefined;
    const obj = current as {
      retry_after_ms?: unknown;
      retryAfterMs?: unknown;
      retryAfter?: unknown;
      cause?: unknown;
      detail?: unknown;
    };
    if (typeof obj.retry_after_ms === "number" && Number.isFinite(obj.retry_after_ms) && obj.retry_after_ms >= 0) {
      return obj.retry_after_ms;
    }
    if (typeof obj.retryAfterMs === "number" && Number.isFinite(obj.retryAfterMs) && obj.retryAfterMs >= 0) {
      return obj.retryAfterMs;
    }
    if (typeof obj.retryAfter === "number" && Number.isFinite(obj.retryAfter) && obj.retryAfter >= 0) {
      return obj.retryAfter * 1000;
    }
    if (typeof obj.retryAfter === "string" && obj.retryAfter.trim()) {
      const sec = Number(obj.retryAfter.trim());
      if (Number.isFinite(sec) && sec >= 0) return sec * 1000;
    }
    current = obj.cause ?? obj.detail;
  }
  return undefined;
}

/** Tracks exponential backoff and terminal 4xx rejections for unsynced local project pushes. */
export function createPushRetryTracker(options?: {
  now?: () => number;
  random?: () => number;
  baseMs?: number;
  maxAttempts?: number;
}) {
  const now = options?.now ?? (() => Date.now());
  const random = options?.random ?? Math.random;
  const baseMs = options?.baseMs ?? PUSH_RETRY_BASE_MS;
  const maxAttempts = options?.maxAttempts ?? PUSH_RETRY_MAX_ATTEMPTS;
  const states = new Map<string, PushRetryState>();

  function canAttempt(key: string): boolean {
    const entry = states.get(key);
    if (!entry) return true;
    if (entry.terminal) return false;
    return now() >= entry.nextAttemptAt;
  }

  function recordFailure(key: string, error: unknown): PushRetryState {
    const prev = states.get(key);
    const attempts = (prev?.attempts ?? 0) + 1;
    const status = extractHttpStatus(error);
    if (isTerminalClientStatus(status) || attempts >= maxAttempts) {
      const terminalState: PushRetryState = {
        attempts,
        nextAttemptAt: Number.POSITIVE_INFINITY,
        terminal: true,
      };
      states.set(key, terminalState);
      return terminalState;
    }
    const hintMs = extractRetryAfterMs(error);
    const rawDelay = nextDelay(attempts - 1, hintMs, baseMs);
    const r = random();
    const u = Number.isFinite(r) ? Math.min(1, Math.max(0, r)) : 0;
    const bounded = Math.min(Math.max(PUSH_RETRY_CEILING_MS, hintMs ?? 0), rawDelay);
    const jittered = Math.round(bounded * (0.75 + 0.25 * u));
    const delay = hintMs !== undefined ? Math.max(hintMs, jittered) : jittered;
    const nextState: PushRetryState = {
      attempts,
      nextAttemptAt: now() + delay,
      terminal: false,
    };
    states.set(key, nextState);
    return nextState;
  }

  function clear(key: string): void {
    states.delete(key);
  }

  function stateOf(key: string): PushRetryState | undefined {
    return states.get(key);
  }

  return { canAttempt, recordFailure, clear, stateOf };
}

/** Preserves local-only UI metadata (e.g. `machineId`, `sessionFolder`) on a server-returned record. */
export function mergeServerProjectWithLocal(
  remote: WorkspaceProject,
  local?: WorkspaceProject | null,
): WorkspaceProject {
  const machineId = remote.machineId ?? local?.machineId ?? null;
  const sessionId = remote.sessionId ?? local?.sessionId ?? null;
  const sessionFolder =
    remote.sessionFolder !== undefined ? remote.sessionFolder : local?.sessionFolder;
  return {
    ...remote,
    ...(machineId ? { machineId } : {}),
    ...(sessionId ? { sessionId } : {}),
    ...(sessionFolder !== undefined ? { sessionFolder } : {}),
    taskIds: [...new Set([...remote.taskIds, ...(local?.taskIds ?? [])])],
  };
}

/**
 * Reconciles cached local projects against an authoritative remote snapshot:
 * - Drops previously synced items (`version != null`) absent from `remote` (archived on another device).
 * - Keeps unsynced local-only items (`version == null`) so they can be pushed up cleanly.
 * - Refreshes server `version` and fields on items still present remotely while retaining `machineId`.
 * - Caches remote-only projects locally so subsequent reloads render the full list immediately.
 */
export function reconcileLocalProjectsWithRemote(
  local: readonly WorkspaceProject[],
  remote: readonly WorkspaceProject[],
): WorkspaceProject[] {
  const remoteById = new Map(remote.map((item) => [item.id, item]));
  const next: WorkspaceProject[] = [];
  const seen = new Set<string>();
  for (const item of local) {
    const server = remoteById.get(item.id);
    if (!server) {
      if (item.version === undefined) {
        seen.add(item.id);
        next.push(item);
      }
      continue;
    }
    seen.add(item.id);
    const remoteAhead =
      server.version !== undefined &&
      (item.version === undefined || server.version > item.version);
    if (remoteAhead) {
      next.push(mergeServerProjectWithLocal(server, item));
    } else {
      next.push({
        ...item,
        ...(server.version !== undefined ? { version: server.version } : {}),
        ...(server.sessionId && !item.sessionId ? { sessionId: server.sessionId } : {}),
        taskIds: [...new Set([...server.taskIds, ...item.taskIds])],
      });
    }
  }
  for (const server of remote) {
    if (seen.has(server.id)) continue;
    seen.add(server.id);
    next.push(mergeServerProjectWithLocal(server, null));
  }
  return next;
}

export type RemoteProjectUpdateOps = {
  readRemote: () => Promise<WorkspaceProject[] | null>;
  createRemote: (input: CreateWorkspaceProjectInput) => Promise<WorkspaceProject | null>;
  patchRemote: (
    projectId: string,
    patch: UpdateWorkspaceProjectInput,
  ) => Promise<WorkspaceProject | null>;
};

export function toCreateProjectInput(item: WorkspaceProject): CreateWorkspaceProjectInput {
  return {
    ...(isValidWorkspaceProjectId(item.id) ? { id: item.id } : {}),
    name: item.name,
    icon: item.icon,
    color: item.color,
    iconImage: item.iconImage,
    folderIds: item.folderIds,
  };
}

export function buildSessionBoundProject(
  existing: WorkspaceProject,
  sessionId: string,
  sessionFolder: string,
  timestamp: number,
): { bare: string; next: WorkspaceProject } {
  const bare = bareTaskRef(sessionId);
  const taskIds = existing.taskIds.some((id) => id === sessionId || bareTaskRef(id) === bare)
    ? existing.taskIds
    : [...existing.taskIds, sessionId];
  return {
    bare,
    next: { ...existing, sessionId, sessionFolder, taskIds, updatedAt: timestamp },
  };
}

/**
 * Syncs a Workspace Project edit/session-bind to `/v1/workspaces/:id/projects/:projectId`:
 * - Sends `if_version` on PATCH.
 * - When `version` is missing or PATCH rejects (e.g. 409 conflict), re-reads remote ONCE,
 *   retries PATCH with the fresh `version`, or creates the project remotely if absent.
 */
export async function syncProjectUpdateRemote(
  id: string,
  updated: WorkspaceProject,
  patch: UpdateWorkspaceProjectInput,
  ops: RemoteProjectUpdateOps,
): Promise<WorkspaceProject | null> {
  const initialVersion = patch.ifVersion ?? updated.version;
  if (initialVersion !== undefined) {
    const first = await ops.patchRemote(id, { ...patch, ifVersion: initialVersion });
    if (first) return first;
  }
  const snapshot = await ops.readRemote();
  if (snapshot === null) return null;
  const latest = snapshot.find((item) => item.id === id);
  if (latest && latest.version !== undefined) {
    return await ops.patchRemote(id, { ...patch, ifVersion: latest.version });
  }
  if (!latest) {
    return await ops.createRemote(toCreateProjectInput(updated));
  }
  return null;
}
