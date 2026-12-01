import { borrarPref, escribirPref, leerPref } from "./prefs.ts";
import { workspaceViewKey } from "./workspace-view-scope.ts";

/** Last active task persisted per workspace so startup reopens it cleanly. */
export type StoredLastTask = {
  id: string;
  project: string;
};

export type RestorableSessionRow = {
  id: string;
  archived?: boolean | null;
};

const LAST_TASK_PREFIX = "activeTask.";
const LEGACY_TABS_PREFIX = "pestanas.";

function isProvisionalId(id: string): boolean {
  return id.startsWith("nueva:");
}

function asStoredTask(raw: unknown): StoredLastTask | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const entry = raw as Record<string, unknown>;
  if (typeof entry.id !== "string" || !entry.id || isProvisionalId(entry.id)) return null;
  if (typeof entry.project !== "string") return null;
  return { id: entry.id, project: entry.project };
}

/** Read-only fallback for the active task tab stored by pre-ActiveView builds. */
function readLegacyActiveTab(workspace: string, context?: string | null): StoredLastTask | null {
  const legacy = leerPref<unknown>(`${LEGACY_TABS_PREFIX}${workspaceViewKey(workspace, context)}`, null);
  if (!legacy || typeof legacy !== "object" || Array.isArray(legacy)) return null;
  const record = legacy as Record<string, unknown>;
  if (typeof record.activa !== "string" || !record.activa || !Array.isArray(record.abiertas)) return null;
  for (const tab of record.abiertas) {
    if (!tab || typeof tab !== "object") continue;
    const item = tab as Record<string, unknown>;
    if (item.id !== record.activa) continue;
    if (item.clase !== undefined && item.clase !== "tarea") return null;
    return asStoredTask({ id: item.id, project: item.project });
  }
  return null;
}

export function lastTaskKey(workspace: string, context?: string | null): string {
  return `${LAST_TASK_PREFIX}${workspaceViewKey(workspace, context)}`;
}

export function readLastTask(workspace: string | null, context?: string | null): StoredLastTask | null {
  if (!workspace) return null;
  const stored = asStoredTask(leerPref<unknown>(lastTaskKey(workspace, context), null));
  if (stored) return stored;
  return readLegacyActiveTab(workspace, context);
}

export function saveLastTask(
  workspace: string | null,
  task: StoredLastTask | null,
  context?: string | null,
): void {
  if (!workspace) return;
  const key = lastTaskKey(workspace, context);
  if (task === null) {
    borrarPref(key);
    return;
  }
  if (!task.id || isProvisionalId(task.id)) return;
  escribirPref(key, { id: task.id, project: task.project });
}

export function updateLastTaskProject(
  workspace: string | null,
  id: string,
  project: string,
  context?: string | null,
): void {
  if (!workspace || !id) return;
  const saved = readLastTask(workspace, context);
  if (saved && saved.id === id && saved.project !== project) {
    saveLastTask(workspace, { id, project }, context);
  }
}

export function clearLastTaskIfMatch(
  workspace: string | null,
  ids: readonly string[],
  context?: string | null,
): void {
  if (!workspace || ids.length === 0) return;
  const saved = readLastTask(workspace, context);
  if (saved && ids.includes(saved.id)) {
    saveLastTask(workspace, null, context);
  }
}

/**
 * Resolves the saved task against the workspace's live sessions.
 * Returns the task (with its current folder if moved), or `null` while clearing
 * any stale reference when the task is gone or archived.
 */
export function resolveRestorableLastTask(
  workspace: string | null,
  sessions: Record<string, readonly RestorableSessionRow[]>,
  context?: string | null,
): StoredLastTask | null {
  const saved = readLastTask(workspace, context);
  if (!saved) return null;

  const direct = sessions[saved.project]?.find((row) => row.id === saved.id);
  if (direct) {
    if (direct.archived) {
      saveLastTask(workspace, null, context);
      return null;
    }
    return saved;
  }

  for (const [project, rows] of Object.entries(sessions)) {
    if (project === saved.project) continue;
    const found = rows.find((row) => row.id === saved.id);
    if (!found) continue;
    if (found.archived) {
      saveLastTask(workspace, null, context);
      return null;
    }
    const updated = { id: saved.id, project };
    saveLastTask(workspace, updated, context);
    return updated;
  }

  saveLastTask(workspace, null, context);
  return null;
}
