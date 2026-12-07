/**
 * Pure Workspace Projects (`Proyectos`) domain model, parsers, serializers, merge & filters.
 * Zero transport, engine-client, or `@tauri-apps/*` imports so Desktop, Web, and Mobile Metro
 * share a single source of truth without pulling native Tauri bindings into Mobile bundles.
 */
import {
  DEFAULT_PROJECT_COLOR,
  DEFAULT_PROJECT_ICON,
  normalizeProjectColor,
  normalizeProjectIcon,
  normalizeProjectIconImage,
  type ProjectIconId,
} from "../../ui/src/projectIcons.ts";

export const WORKSPACE_PROJECTS_FEATURE = "workspace_projects_v1";

export type WorkspaceProject = {
  id: string;
  name: string;
  description?: string | null;
  icon: ProjectIconId;
  color: string;
  iconImage?: string | null;
  /** Preferred target machine (`computer_id` or `"local"`) chosen for this Project. */
  machineId?: string | null;
  folderIds: string[];
  /** Legacy optional bots list preserved for tolerant parsing of older payloads. */
  botNames?: string[];
  /** Persistent chat session created for this Project, if any. */
  sessionId?: string | null;
  /** Target folder where the persistent session lives (`""` for workspace root). */
  sessionFolder?: string | null;
  /** Mobile host id where the persistent session lives, if known. */
  sessionHost?: string | null;
  taskIds: string[];
  /** Monotonic server version from `/v1/workspaces/:id/projects` (`undefined` = local-only unsynced). */
  version?: number;
  createdAt?: number;
  updatedAt?: number;
};

export type CreateWorkspaceProjectInput = {
  /** Optional client-generated `prj_...` id (sent only when matching `/^prj_[A-Za-z0-9_-]{8,64}$/`). */
  id?: string;
  name: string;
  description?: string | null;
  icon?: ProjectIconId;
  color?: string | null;
  iconImage?: string | null;
  machineId?: string | null;
  folderIds: string[];
  botNames?: string[];
};

export type UpdateWorkspaceProjectInput = {
  /** Optimistic-concurrency version required by `PATCH /v1/workspaces/:id/projects/:projectId`. */
  ifVersion?: number;
  name?: string;
  description?: string | null;
  icon?: ProjectIconId;
  color?: string | null;
  iconImage?: string | null;
  machineId?: string | null;
  folderIds?: string[];
  sessionId?: string | null;
  sessionFolder?: string | null;
  sessionHost?: string | null;
};

export type WorkspaceProjectsSnapshot = {
  projects: WorkspaceProject[];
  taskProjects: Record<string, string>;
};

export type WorkspaceProjectsSource = {
  read(workspace: string, context?: string): Promise<WorkspaceProjectsSnapshot | null>;
  create(workspace: string, input: CreateWorkspaceProjectInput, context?: string): Promise<WorkspaceProject | null>;
  update?(workspace: string, projectId: string, patch: UpdateWorkspaceProjectInput, context?: string): Promise<WorkspaceProject | null>;
  archive?(workspace: string, projectId: string, context?: string): Promise<boolean>;
  assignTask(workspace: string, taskRef: string, projectId: string | null, context?: string): Promise<boolean>;
  forget(context?: string): void;
};

export type ProjectScopedTaskLike = {
  id: string;
  workspace_project_id?: string | null;
  project_id?: string | null;
  parent?: string | null;
  launched_by?: string | null;
};

/** Strict project id pattern enforced by `workspaces` (`z.strictObject`). */
export const WORKSPACE_PROJECT_ID_RE = /^prj_[A-Za-z0-9_-]{8,64}$/;

/** Strict bare task/session ref pattern enforced by `workspaces`. */
export const WORKSPACE_TASK_REF_RE = /^[A-Za-z0-9_-]{1,128}$/;

export function isValidWorkspaceProjectId(id: string | null | undefined): id is string {
  return typeof id === "string" && WORKSPACE_PROJECT_ID_RE.test(id.trim());
}

/** Strips fleet `machine~` or mobile `host/` prefixes from a composite task id to obtain the bare ref. */
export function bareTaskRef(id: string): string {
  const tilde = id.indexOf("~");
  const afterTilde = tilde >= 0 ? id.slice(tilde + 1) : id;
  const slash = afterTilde.lastIndexOf("/");
  return slash >= 0 ? afterTilde.slice(slash + 1) : afterTilde;
}

/** Normalizes a task/session ref to a bare id matching `/^[A-Za-z0-9_-]{1,128}$/`, or `null`. */
export function normalizeTaskRef(id: string | null | undefined): string | null {
  if (typeof id !== "string") return null;
  const bare = bareTaskRef(id.trim());
  return WORKSPACE_TASK_REF_RE.test(bare) ? bare : null;
}

const ACCOUNT_ID = /^[1-9][0-9]{0,18}$/;

export function workspaceProjectsPath(accountWorkspaceId: string): string | null {
  return ACCOUNT_ID.test(accountWorkspaceId) ? `/v1/workspaces/${encodeURIComponent(accountWorkspaceId)}/projects` : null;
}

export function workspaceProjectPath(accountWorkspaceId: string, projectId: string): string | null {
  const base = workspaceProjectsPath(accountWorkspaceId);
  return base && projectId.trim() ? `${base}/${encodeURIComponent(projectId.trim())}` : null;
}

export function workspaceProjectTaskPath(accountWorkspaceId: string, taskRef: string): string | null {
  const base = workspaceProjectsPath(accountWorkspaceId);
  const ref = normalizeTaskRef(taskRef);
  return base && ref ? `${base}/tasks/${encodeURIComponent(ref)}` : null;
}

export function workspaceProjectsStorageKey(workspaceId: string): string {
  return `danil.workspace_projects.${workspaceId}`.replace(/[^\w.-]/g, "_");
}

function readStringList(...candidates: unknown[]): string[] {
  for (const candidate of candidates) {
    if (!Array.isArray(candidate)) continue;
    const out: string[] = [];
    const seen = new Set<string>();
    for (const item of candidate) {
      const value =
        typeof item === "string"
          ? item.trim()
          : item && typeof item === "object" && typeof (item as { id?: unknown }).id === "string"
            ? (item as { id: string }).id.trim()
            : item && typeof item === "object" && typeof (item as { name?: unknown }).name === "string"
              ? (item as { name: string }).name.trim()
              : "";
      if (value && !seen.has(value)) {
        seen.add(value);
        out.push(value);
      }
    }
    return out;
  }
  return [];
}

function readTimestamp(...candidates: unknown[]): number | undefined {
  for (const value of candidates) {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim()) {
      const parsed = Date.parse(value);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return undefined;
}

function readOptionalString(...candidates: unknown[]): string | null {
  for (const value of candidates) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

/** Tolerant parser for a single Workspace Project payload (camelCase or snake_case). */
export function parseWorkspaceProject(value: unknown): WorkspaceProject | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const wrapped = (value as { project?: unknown }).project;
  const raw =
    wrapped && typeof wrapped === "object" && !Array.isArray(wrapped)
      ? (wrapped as Record<string, unknown>)
      : (value as Record<string, unknown>);
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (!id || !name) return null;
  const description = readOptionalString(raw.description);
  const icon = normalizeProjectIcon(raw.icon);
  const color = normalizeProjectColor(raw.color);
  const iconImage = normalizeProjectIconImage(raw.iconImage ?? raw.icon_image);
  const machineId = readOptionalString(raw.machineId, raw.machine_id);
  const sessionId = readOptionalString(raw.sessionId, raw.session_id, raw.chatSessionId, raw.chat_session_id);
  const sessionFolder =
    typeof raw.sessionFolder === "string" ? raw.sessionFolder : typeof raw.session_folder === "string" ? raw.session_folder : null;
  const sessionHost = readOptionalString(raw.sessionHost, raw.session_host);
  const createdAt = readTimestamp(raw.createdAt, raw.created_at);
  const updatedAt = readTimestamp(raw.updatedAt, raw.updated_at);
  const version =
    typeof raw.version === "number" && Number.isInteger(raw.version) && raw.version >= 0 ? raw.version : undefined;
  const taskIds = readStringList(raw.taskIds, raw.task_ids, raw.tasks);
  if (sessionId && !taskIds.includes(sessionId)) taskIds.unshift(sessionId);
  const botNames = readStringList(raw.botNames, raw.bot_names, raw.bots, raw.agents);
  return {
    id,
    name,
    ...(description ? { description } : {}),
    icon,
    color,
    ...(iconImage ? { iconImage } : {}),
    ...(machineId ? { machineId } : {}),
    folderIds: readStringList(raw.folderIds, raw.folder_ids, raw.folders),
    ...(botNames.length ? { botNames } : {}),
    ...(sessionId ? { sessionId } : {}),
    ...(sessionFolder !== null ? { sessionFolder } : {}),
    ...(sessionHost ? { sessionHost } : {}),
    taskIds,
    ...(version !== undefined ? { version } : {}),
    ...(createdAt !== undefined ? { createdAt } : {}),
    ...(updatedAt !== undefined ? { updatedAt } : {}),
  };
}

/** Tolerant parser for `GET /v1/workspaces/:id/projects` (`{ projects: [...], task_projects?: {...} }`, `{ items: [...] }`, or `[...]`). */
export function parseWorkspaceProjectsSnapshot(value: unknown): WorkspaceProjectsSnapshot | null {
  const list = Array.isArray(value)
    ? value
    : value && typeof value === "object" && Array.isArray((value as { projects?: unknown }).projects)
      ? (value as { projects: unknown[] }).projects
      : value && typeof value === "object" && Array.isArray((value as { items?: unknown }).items)
        ? (value as { items: unknown[] }).items
        : null;
  if (!list) return null;
  const projects: WorkspaceProject[] = [];
  const byId = new Map<string, WorkspaceProject>();
  for (const entry of list) {
    const parsed = parseWorkspaceProject(entry);
    if (!parsed || byId.has(parsed.id)) continue;
    byId.set(parsed.id, parsed);
    projects.push(parsed);
  }
  const taskProjects: Record<string, string> = {};
  const rawTaskProjects =
    value && typeof value === "object" && !Array.isArray(value)
      ? ((value as { task_projects?: unknown; taskProjects?: unknown }).task_projects ??
        (value as { taskProjects?: unknown }).taskProjects)
      : null;
  if (rawTaskProjects && typeof rawTaskProjects === "object" && !Array.isArray(rawTaskProjects)) {
    for (const [taskRef, projectId] of Object.entries(rawTaskProjects as Record<string, unknown>)) {
      if (typeof projectId !== "string" || !projectId.trim()) continue;
      const trimmedProjectId = projectId.trim();
      taskProjects[taskRef] = trimmedProjectId;
      const owner = byId.get(trimmedProjectId);
      if (owner && !owner.taskIds.includes(taskRef)) owner.taskIds = [...owner.taskIds, taskRef];
    }
  }
  return { projects, taskProjects };
}

/** Tolerant parser for `GET /v1/workspaces/:id/projects` returning only the project list (with `task_projects` folded into `taskIds`). */
export function parseWorkspaceProjects(value: unknown): WorkspaceProject[] | null {
  return parseWorkspaceProjectsSnapshot(value)?.projects ?? null;
}

/**
 * Merges remote projects with local fallback state without resurrecting remotely archived projects:
 * drops synced local items (`version != null`) missing from `remote`, keeps unsynced (`version == null`)
 * and local-only fields such as `machineId`.
 */
export function mergeWorkspaceProjects(
  remote: readonly WorkspaceProject[] | null | undefined,
  local: readonly WorkspaceProject[] | null | undefined,
): WorkspaceProject[] {
  if (remote == null) return [...(local ?? [])];
  const byId = new Map<string, WorkspaceProject>(remote.map((item) => [item.id, item]));
  for (const item of local ?? []) {
    const existing = byId.get(item.id);
    if (!existing) {
      if (item.version === undefined) byId.set(item.id, item);
      continue;
    }
    const remoteAhead = existing.version !== undefined && item.version !== undefined && existing.version > item.version;
    const localNewer = !remoteAhead && (item.updatedAt ?? 0) > (existing.updatedAt ?? 0);
    const mergedTasks = [...new Set([...existing.taskIds, ...item.taskIds])];
    const mergedMachineId = localNewer
      ? (item.machineId !== undefined ? item.machineId : (existing.machineId ?? null))
      : (existing.machineId ?? item.machineId ?? null);
    const mergedVersion =
      existing.version !== undefined && item.version !== undefined
        ? Math.max(existing.version, item.version)
        : (existing.version ?? item.version);
    const visual = localNewer
      ? { name: item.name, icon: item.icon, color: item.color, iconImage: item.iconImage ?? null, folderIds: item.folderIds, updatedAt: item.updatedAt }
      : {
          icon: existing.icon || item.icon || DEFAULT_PROJECT_ICON,
          color: existing.color || item.color || DEFAULT_PROJECT_COLOR,
          iconImage: existing.iconImage ?? item.iconImage ?? null,
          folderIds: existing.folderIds.length ? existing.folderIds : item.folderIds,
        };
    byId.set(item.id, {
      ...existing,
      ...visual,
      ...(mergedMachineId ? { machineId: mergedMachineId } : {}),
      ...(mergedVersion !== undefined ? { version: mergedVersion } : {}),
      ...(existing.sessionId || item.sessionId ? { sessionId: existing.sessionId ?? item.sessionId } : {}),
      ...(existing.sessionFolder !== undefined || item.sessionFolder !== undefined ? { sessionFolder: existing.sessionFolder ?? item.sessionFolder } : {}),
      ...(existing.sessionHost || item.sessionHost ? { sessionHost: existing.sessionHost ?? item.sessionHost } : {}),
      taskIds: mergedTasks,
    });
  }
  return [...byId.values()];
}

/** Single-folder workdir fallback: 1 attached folder targets that folder; 0 or >1 targets workspace root (`""`). */
export function projectTargetFolder(project: Pick<WorkspaceProject, "folderIds">): string {
  return project.folderIds.length === 1 ? project.folderIds[0] : "";
}

/** True when a task belongs to an existing Workspace Project (must stay out of standalone `Tareas`). */
export function isProjectOwnedTask(task: ProjectScopedTaskLike, projects: readonly WorkspaceProject[]): boolean {
  if (!projects.length) return false;
  const explicit = typeof task.workspace_project_id === "string" ? task.workspace_project_id.trim() : "";
  if (explicit && projects.some((project) => project.id === explicit)) return true;
  const bare = bareTaskRef(task.id);
  for (const project of projects) {
    if (project.sessionId && (task.id === project.sessionId || bare === bareTaskRef(project.sessionId))) return true;
    if (project.taskIds.some((id) => id === task.id || bareTaskRef(id) === bare)) return true;
  }
  return false;
}

/** Filters standalone `Tareas` rows by excluding tasks owned by an existing Workspace Project. */
export function filterStandaloneSessions<T extends ProjectScopedTaskLike>(
  sessionsByFolder: Record<string, T[]>,
  projects: readonly WorkspaceProject[],
): Record<string, T[]> {
  if (!projects.length) return sessionsByFolder;
  const knownProjectIds = new Set<string>();
  const ownedIds = new Set<string>();
  for (const project of projects) {
    knownProjectIds.add(project.id);
    if (project.sessionId) { ownedIds.add(project.sessionId); ownedIds.add(bareTaskRef(project.sessionId)); }
    for (const id of project.taskIds) { ownedIds.add(id); ownedIds.add(bareTaskRef(id)); }
  }
  const out: Record<string, T[]> = {};
  for (const [folder, rows] of Object.entries(sessionsByFolder)) {
    out[folder] = rows.filter((row) => {
      const explicit = typeof row.workspace_project_id === "string" ? row.workspace_project_id.trim() : "";
      if (explicit && knownProjectIds.has(explicit)) return false;
      return !ownedIds.has(row.id) && !ownedIds.has(bareTaskRef(row.id));
    });
  }
  return out;
}

/** Serializes a CreateWorkspaceProjectInput for `POST /v1/workspaces/:id/projects` (`z.strictObject`). */
export function workspaceProjectCreatePayload(input: CreateWorkspaceProjectInput): Record<string, unknown> {
  const folderIds = [...new Set(input.folderIds.map((id) => id.trim()).filter(Boolean))];
  const iconImage = normalizeProjectIconImage(input.iconImage);
  return {
    ...(isValidWorkspaceProjectId(input.id) ? { id: input.id.trim() } : {}),
    name: input.name.trim(),
    icon: normalizeProjectIcon(input.icon),
    color: normalizeProjectColor(input.color),
    ...(iconImage ? { icon_image: iconImage } : {}),
    folders: folderIds.map((id) => ({ id })),
  };
}

/** Serializes an UpdateWorkspaceProjectInput for `PATCH /v1/workspaces/:id/projects/:projectId` (`z.strictObject`). */
export function workspaceProjectUpdatePayload(patch: UpdateWorkspaceProjectInput): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  if (typeof patch.ifVersion === "number" && Number.isInteger(patch.ifVersion) && patch.ifVersion >= 0) body.if_version = patch.ifVersion;
  if (patch.name?.trim()) body.name = patch.name.trim();
  if (patch.icon !== undefined) body.icon = normalizeProjectIcon(patch.icon);
  if (patch.color !== undefined) body.color = normalizeProjectColor(patch.color);
  if (patch.iconImage !== undefined) body.icon_image = normalizeProjectIconImage(patch.iconImage);
  if (patch.folderIds !== undefined) {
    body.folders = [...new Set(patch.folderIds.map((id) => id.trim()).filter(Boolean))].map((id) => ({ id }));
  }
  if (patch.sessionId !== undefined) {
    if (patch.sessionId === null) body.chat_session_id = null;
    else {
      const ref = normalizeTaskRef(patch.sessionId);
      if (ref) body.chat_session_id = ref;
    }
  }
  return body;
}
