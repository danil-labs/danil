/**
 * Workspace Projects (`Proyectos`) for the mobile web app:
 * - Edge contract: `GET/POST /v1/workspaces/:id/projects`,
 *   `PATCH/DELETE /v1/workspaces/:id/projects/:projectId`
 * - Engine capability: `workspace_projects_v1` (tolerant fallback on `404`/`501`/`command_unsupported`)
 * - Stores icon, color, and small 96x96 image data URL (`iconImage` / `icon_image`) without requiring bots
 * - Pure helpers to keep Project tasks inside their Project view and out of standalone `Tareas`,
 *   single-folder workdir fallback (`projectTargetFolder`), and Tasks view sanitization.
 *
 * No React Native imports: tested directly in Node.
 */
import {
  DEFAULT_PROJECT_COLOR,
  DEFAULT_PROJECT_ICON,
  normalizeProjectColor,
  normalizeProjectIcon,
  normalizeProjectIconImage,
  type ProjectIconId,
} from "@terminus/design";
import { isAppCommand } from "@terminus/protocol";
import { DEFAULT_SIDEBAR_VIEW, type SidebarView, sanitizeSidebarView } from "@terminus/tasks";
import type { Host } from "./hosts.ts";

export const WORKSPACE_PROJECTS_FEATURE = "workspace_projects_v1";

export type WorkspaceProject = {
  id: string;
  name: string;
  description?: string | null;
  icon: ProjectIconId;
  color: string;
  iconImage?: string | null;
  folderIds: string[];
  /** Chosen target machine id (cloud VM or local/paired computer). */
  machineId?: string | null;
  /** Legacy optional bots list preserved for tolerant parsing of older payloads. */
  botNames?: string[];
  sessionId?: string | null;
  sessionFolder?: string | null;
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
  folderIds: string[];
  machineId?: string | null;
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
  folderIds?: string[];
  machineId?: string | null;
  sessionId?: string | null;
  sessionFolder?: string | null;
  sessionHost?: string | null;
};

export type ProjectScopedTask = {
  id: string;
  host?: string;
  project_id?: string | null;
  workspace_project_id?: string | null;
};

const ACCOUNT_ID = /^[1-9][0-9]{0,18}$/;

/** Strict project id pattern enforced by `workspaces` (`z.strictObject`). */
export const WORKSPACE_PROJECT_ID_RE = /^prj_[A-Za-z0-9_-]{8,64}$/;

/** Strict bare task/session ref pattern enforced by `workspaces`. */
export const WORKSPACE_TASK_REF_RE = /^[A-Za-z0-9_-]{1,128}$/;

export function isValidWorkspaceProjectId(id: string | null | undefined): id is string {
  return typeof id === "string" && WORKSPACE_PROJECT_ID_RE.test(id.trim());
}

/** Strips fleet `machine~` or mobile `host/` prefixes to obtain the bare task/session ref. */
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

/**
 * Serializes a CreateWorkspaceProjectInput for `POST /v1/workspaces/:id/projects`.
 * Matches `workspaces`'s strict schema (`z.strictObject`): ONLY emits accepted keys.
 */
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

/**
 * Serializes an UpdateWorkspaceProjectInput for `PATCH /v1/workspaces/:id/projects/:projectId`.
 * Matches `workspaces`'s strict schema (`z.strictObject`): requires `if_version` and ONLY emits accepted keys.
 */
export function workspaceProjectUpdatePayload(patch: UpdateWorkspaceProjectInput): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  if (
    typeof patch.ifVersion === "number" &&
    Number.isInteger(patch.ifVersion) &&
    patch.ifVersion >= 0
  ) {
    body.if_version = patch.ifVersion;
  }
  if (patch.name?.trim()) body.name = patch.name.trim();
  if (patch.icon !== undefined) body.icon = normalizeProjectIcon(patch.icon);
  if (patch.color !== undefined) body.color = normalizeProjectColor(patch.color);
  if (patch.iconImage !== undefined) body.icon_image = normalizeProjectIconImage(patch.iconImage);
  if (patch.folderIds !== undefined) {
    const folderIds = [...new Set(patch.folderIds.map((id) => id.trim()).filter(Boolean))];
    body.folders = folderIds.map((id) => ({ id }));
  }
  if (patch.sessionId !== undefined) {
    if (patch.sessionId === null) {
      body.chat_session_id = null;
    } else {
      const ref = normalizeTaskRef(patch.sessionId);
      if (ref) body.chat_session_id = ref;
    }
  }
  return body;
}

/** Relative `/v1` edge path for a workspace's projects collection by account workspace id. */
export function workspaceProjectsPath(accountWorkspaceId: string): string | null {
  return ACCOUNT_ID.test(accountWorkspaceId) ? `workspaces/${accountWorkspaceId}/projects` : null;
}

/** Relative `/v1` edge path for a single Workspace Project (`PATCH /v1/workspaces/:id/projects/:projectId`). */
export function workspaceProjectPath(accountWorkspaceId: string, projectId: string): string | null {
  const base = workspaceProjectsPath(accountWorkspaceId);
  return base && projectId.trim() ? `${base}/${encodeURIComponent(projectId.trim())}` : null;
}

/** Storage key for local workspace project fallback when edge/engine does not expose the route yet. */
export function projectsStorageKey(workspaceId: string): string {
  return `terminus.projects.${workspaceId}`.replace(/[^\w.-]/g, "_");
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

/** Tolerant parser for a single Workspace Project row (camelCase or snake_case, optional fields). */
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
  const sessionId = readOptionalString(
    raw.sessionId,
    raw.session_id,
    raw.chatSessionId,
    raw.chat_session_id,
  );
  const sessionFolder =
    typeof raw.sessionFolder === "string"
      ? raw.sessionFolder
      : typeof raw.session_folder === "string"
        ? raw.session_folder
        : null;
  const sessionHost = readOptionalString(raw.sessionHost, raw.session_host);
  const version =
    typeof raw.version === "number" && Number.isInteger(raw.version) && raw.version >= 0
      ? raw.version
      : undefined;
  const createdAt = readTimestamp(raw.createdAt, raw.created_at);
  const updatedAt = readTimestamp(raw.updatedAt, raw.updated_at);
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
    folderIds: readStringList(raw.folderIds, raw.folder_ids, raw.folders),
    ...(machineId ? { machineId } : {}),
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

/** Tolerant parser for `GET /v1/workspaces/:id/projects` (`{ projects: [...] }` or `[...]`). */
export function parseWorkspaceProjects(value: unknown): WorkspaceProject[] | null {
  const list = Array.isArray(value)
    ? value
    : value && typeof value === "object" && Array.isArray((value as { projects?: unknown }).projects)
      ? ((value as { projects: unknown[] }).projects)
      : value && typeof value === "object" && Array.isArray((value as { items?: unknown }).items)
        ? ((value as { items: unknown[] }).items)
        : null;
  if (!list) return null;
  const out: WorkspaceProject[] = [];
  const seen = new Set<string>();
  for (const entry of list) {
    const parsed = parseWorkspaceProject(entry);
    if (!parsed || seen.has(parsed.id)) continue;
    seen.add(parsed.id);
    out.push(parsed);
  }
  return out;
}

/**
 * Merges remote/engine projects with locally cached or edited projects without resurrecting
 * remotely archived records:
 * - When `remote` is null/undefined, returns `local`.
 * - When `remote` is an array, drops previously synced local items (`version != null`) missing
 *   from `remote`, while keeping unsynced local-only items (`version == null`) and local `machineId`.
 */
export function mergeWorkspaceProjects(
  remote: readonly WorkspaceProject[] | null | undefined,
  local: readonly WorkspaceProject[] | null | undefined,
): WorkspaceProject[] {
  if (remote == null) return [...(local ?? [])];
  const byId = new Map<string, WorkspaceProject>();
  for (const item of remote) byId.set(item.id, item);
  for (const item of local ?? []) {
    const existing = byId.get(item.id);
    if (!existing) {
      if (item.version === undefined) {
        byId.set(item.id, item);
      }
    } else {
      const remoteAhead =
        existing.version !== undefined &&
        item.version !== undefined &&
        existing.version > item.version;
      const localNewer = !remoteAhead && (item.updatedAt ?? 0) > (existing.updatedAt ?? 0);
      const mergedMachineId = localNewer
        ? (item.machineId !== undefined ? item.machineId : existing.machineId)
        : (existing.machineId ?? item.machineId);
      const mergedVersion =
        existing.version !== undefined && item.version !== undefined
          ? Math.max(existing.version, item.version)
          : (existing.version ?? item.version);
      byId.set(item.id, {
        ...existing,
        ...(localNewer
          ? {
              name: item.name,
              icon: item.icon,
              color: item.color,
              iconImage: item.iconImage ?? null,
              folderIds: item.folderIds,
              updatedAt: item.updatedAt,
            }
          : {
              icon: existing.icon || item.icon || DEFAULT_PROJECT_ICON,
              color: existing.color || item.color || DEFAULT_PROJECT_COLOR,
              iconImage: existing.iconImage ?? item.iconImage ?? null,
              folderIds: [...new Set([...existing.folderIds, ...item.folderIds])],
            }),
        ...(mergedMachineId !== undefined ? { machineId: mergedMachineId } : {}),
        ...(mergedVersion !== undefined ? { version: mergedVersion } : {}),
        ...(existing.sessionId || item.sessionId ? { sessionId: existing.sessionId ?? item.sessionId } : {}),
        ...(existing.sessionFolder !== undefined || item.sessionFolder !== undefined
          ? { sessionFolder: existing.sessionFolder ?? item.sessionFolder }
          : {}),
        ...(existing.sessionHost || item.sessionHost ? { sessionHost: existing.sessionHost ?? item.sessionHost } : {}),
        taskIds: [...new Set([...existing.taskIds, ...item.taskIds])],
      });
    }
  }
  return [...byId.values()];
}

/** Preserves local-only metadata (`machineId`, `sessionFolder`, `sessionHost`) on a server record. */
export function mergeServerProjectWithLocal(
  remote: WorkspaceProject,
  local?: WorkspaceProject | null,
): WorkspaceProject {
  const machineId = remote.machineId ?? local?.machineId;
  const sessionId = remote.sessionId ?? local?.sessionId;
  const sessionFolder =
    remote.sessionFolder !== undefined ? remote.sessionFolder : local?.sessionFolder;
  const sessionHost = remote.sessionHost ?? local?.sessionHost;
  return {
    ...remote,
    ...(machineId !== undefined ? { machineId } : {}),
    ...(sessionId !== undefined ? { sessionId } : {}),
    ...(sessionFolder !== undefined ? { sessionFolder } : {}),
    ...(sessionHost !== undefined ? { sessionHost } : {}),
    taskIds: [...new Set([...remote.taskIds, ...(local?.taskIds ?? [])])],
  };
}

/** Reconciles cached local projects against an authoritative remote snapshot. */
export function reconcileLocalProjectsWithRemote(
  local: readonly WorkspaceProject[],
  remote: readonly WorkspaceProject[],
): WorkspaceProject[] {
  const remoteById = new Map(remote.map((item) => [item.id, item]));
  const next: WorkspaceProject[] = [];
  for (const item of local) {
    const server = remoteById.get(item.id);
    if (!server) {
      if (item.version === undefined) next.push(item);
      continue;
    }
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
  return next;
}

/**
 * Single-folder workdir fallback:
 * - When a Project has exactly 1 attached folder, target that folder directly.
 * - Otherwise (0 or >1 folders), target workspace root (`""`).
 */
export function projectTargetFolder(project: Pick<WorkspaceProject, "folderIds">): string {
  return project.folderIds.length === 1 ? project.folderIds[0] : "";
}

/**
 * Resolves the pre-selected target host id when creating or editing a Project in mobile web:
 * 1. `projectMachineId` (when editing, if present in `hosts`)
 * 2. `defaultHostId` (workspace's preferred/current host, if present)
 * 3. First available host (`hosts[0]`)
 */
export function resolveInitialProjectHostId(
  hosts: readonly Pick<Host, "id">[],
  projectMachineId?: string | null,
  defaultHostId?: string | null,
): string | null {
  if (hosts.length === 0) return null;
  if (projectMachineId && hosts.some((h) => h.id === projectMachineId)) return projectMachineId;
  if (defaultHostId && hosts.some((h) => h.id === defaultHostId)) return defaultHostId;
  return hosts[0]?.id ?? null;
}

/**
 * Scopes displayed folders in `NewProjectSheet` to the chosen target host:
 * - Includes all folders residing on `hostId` first (local folders & git repos)
 * - Includes git repositories (`kind !== "folder"`) from other hosts when not already present
 * - Always preserves any already-selected folder ids so editing never drops existing selections
 */
export function foldersForProjectHost<
  F extends { id: string; host: string; kind?: "git" | "folder" },
>(
  allFolders: readonly F[],
  hostId: string | null | undefined,
  selectedFolderIds: readonly string[] = [],
): F[] {
  const seen = new Set<string>();
  const out: F[] = [];
  const selected = new Set(selectedFolderIds);
  const push = (folder: F) => {
    if (seen.has(folder.id)) return;
    seen.add(folder.id);
    out.push(folder);
  };
  if (hostId) {
    for (const folder of allFolders) {
      if (folder.host === hostId) push(folder);
    }
    for (const folder of allFolders) {
      if (folder.host !== hostId && (folder.kind !== "folder" || selected.has(folder.id))) {
        push(folder);
      }
    }
    return out;
  }
  for (const folder of allFolders) push(folder);
  return out;
}

function explicitProjectIdOf(task: ProjectScopedTask): string | null {
  const raw = task.workspace_project_id ?? task.project_id;
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

function matchesTaskRef(project: WorkspaceProject, task: ProjectScopedTask): boolean {
  if (project.sessionId && (project.sessionId === task.id || (task.host && project.sessionId === `${task.host}/${task.id}`))) {
    return true;
  }
  if (!project.taskIds.length) return false;
  if (project.taskIds.includes(task.id)) return true;
  if (task.host && project.taskIds.includes(`${task.host}/${task.id}`)) return true;
  return false;
}

/** Returns true if a task belongs to an existing Workspace Project (and therefore must NOT spill into Tareas). */
export function isProjectTask(task: ProjectScopedTask, projects: readonly WorkspaceProject[]): boolean {
  if (!projects.length) return false;
  const explicit = explicitProjectIdOf(task);
  if (explicit && projects.some((project) => project.id === explicit)) return true;
  return projects.some((project) => matchesTaskRef(project, task));
}

/** Standalone tasks only: excludes any task owned by a Workspace Project. */
export function standaloneTasks<T extends ProjectScopedTask>(
  tasks: readonly T[],
  projects: readonly WorkspaceProject[],
): T[] {
  if (!tasks.length) return [];
  return tasks.filter((task) => !isProjectTask(task, projects));
}

/** Tasks belonging to a specific Workspace Project. */
export function projectTasksOf<T extends ProjectScopedTask>(
  project: WorkspaceProject,
  tasks: readonly T[],
): T[] {
  return tasks.filter((task) => explicitProjectIdOf(task) === project.id || matchesTaskRef(project, task));
}

/**
 * Attempts to read Workspace Projects from an engine that advertises `workspace_projects_v1`.
 * Tolerant fallback: returns `null` when the capability or closed-list command is absent or unsupported.
 */
export async function readEngineWorkspaceProjects(
  host: Pick<Host, "features" | "power" | "call">,
  workspace: string,
): Promise<WorkspaceProject[] | null> {
  if (host.power() !== "on") return null;
  if (!host.features?.().includes(WORKSPACE_PROJECTS_FEATURE)) return null;
  const command = "list_workspace_projects";
  if (!isAppCommand(command)) return null;
  try {
    const answer = await host.call<unknown>(command as never, workspace, {});
    return parseWorkspaceProjects(answer.value);
  } catch {
    return null;
  }
}

const ALREADY_EXISTS_PATTERN = /already[_\s-]?exists|conflict|duplicate/i;
const WORKSPACE_PROJECT_MISSING_KEYS = new Set([
  "workspace_projects.error.missing",
  "workspace_projects.error.archived",
]);

function matchesWorkspaceProjectError(value: unknown, test: (text: string) => boolean): boolean {
  let current: unknown = value;
  for (let depth = 0; depth < 4 && current !== null && current !== undefined; depth++) {
    if (typeof current === "string") return test(current);
    if (typeof current !== "object") return false;
    const obj = current as Record<string, unknown>;
    for (const field of [obj.clave, obj.message_key, obj.code, obj.message, obj.what]) {
      if (typeof field === "string" && test(field)) return true;
    }
    if (obj.what && typeof obj.what === "object") {
      const what = obj.what as Record<string, unknown>;
      for (const field of [what.clave, what.message_key]) {
        if (typeof field === "string" && test(field)) return true;
      }
    }
    current = obj.detail;
  }
  return false;
}

/** True when an engine error reports a missing or archived Workspace Project on that machine. */
export function isWorkspaceProjectMissingError(error: unknown): boolean {
  return matchesWorkspaceProjectError(error, (text) => {
    const trimmed = text.trim();
    if (WORKSPACE_PROJECT_MISSING_KEYS.has(trimmed)) return true;
    for (const key of WORKSPACE_PROJECT_MISSING_KEYS) {
      if (trimmed.includes(key)) return true;
    }
    return false;
  });
}

type WorkspaceProjectEngineTarget = Pick<
  WorkspaceProject,
  "id" | "name" | "folderIds" | "icon" | "color" | "iconImage"
>;

function workspaceProjectEnginePayload(project: WorkspaceProjectEngineTarget) {
  return {
    id: project.id,
    name: project.name,
    folders: project.folderIds,
    icon: project.icon ?? null,
    color: project.color ?? null,
    iconImage: project.iconImage ?? null,
  };
}

/**
 * Ensures `<ws>/workspace_projects/<id>/` exists on `host` when it advertises `workspace_projects_v1`.
 * Returns `true` when materialized with the exact `project.id` (or already present), and `false`
 * when unsupported or when an older engine rejects/ignores `id` so callers fall back cleanly.
 */
export async function ensureWorkspaceProjectOnHost(
  host: Pick<Host, "features" | "call">,
  workspace: string,
  project: WorkspaceProjectEngineTarget,
): Promise<boolean> {
  if (!project.id || !project.name) return false;
  if (!host.features?.().includes(WORKSPACE_PROJECTS_FEATURE)) return false;
  if (!isAppCommand("create_workspace_project")) return false;
  try {
    const answer = await host.call<unknown>(
      "create_workspace_project",
      workspace,
      workspaceProjectEnginePayload(project),
    );
    const val = answer?.value;
    if (val && typeof val === "object" && !Array.isArray(val)) {
      const raw = val as { id?: unknown; project?: { id?: unknown } };
      const returnedId =
        typeof raw.id === "string"
          ? raw.id.trim()
          : typeof raw.project?.id === "string"
            ? raw.project.id.trim()
            : "";
      if (returnedId && returnedId !== project.id) return false;
    }
    return true;
  } catch (error) {
    return matchesWorkspaceProjectError(error, (text) => ALREADY_EXISTS_PATTERN.test(text));
  }
}

/** Best-effort sync of a Workspace Project update to an online capable host. */
export async function syncWorkspaceProjectUpdateOnHost(
  host: Pick<Host, "features" | "power" | "call">,
  workspace: string,
  project: WorkspaceProjectEngineTarget,
): Promise<boolean> {
  if (host.power() !== "on" || !project.id || !project.name) return false;
  if (!host.features?.().includes(WORKSPACE_PROJECTS_FEATURE)) return false;
  if (!isAppCommand("update_workspace_project")) return false;
  try {
    await host.call<unknown>(
      "update_workspace_project",
      workspace,
      workspaceProjectEnginePayload(project),
    );
    return true;
  } catch (error) {
    if (isWorkspaceProjectMissingError(error)) {
      return ensureWorkspaceProjectOnHost(host, workspace, project);
    }
    return false;
  }
}

/** Best-effort sync of a Workspace Project archive/delete to an online capable host. */
export async function syncWorkspaceProjectDeleteOnHost(
  host: Pick<Host, "features" | "power" | "call">,
  workspace: string,
  projectId: string,
): Promise<boolean> {
  if (host.power() !== "on" || !projectId) return false;
  if (!host.features?.().includes(WORKSPACE_PROJECTS_FEATURE)) return false;
  if (!isAppCommand("delete_workspace_project")) return false;
  try {
    await host.call<unknown>("delete_workspace_project", workspace, { id: projectId });
    return true;
  } catch {
    return false;
  }
}

/**
 * Materializes the Workspace Project on `host` before creating a task, with automatic
 * single retry without `workspaceProjectId` if an older engine returns
 * `workspace_projects.error.missing` or `workspace_projects.error.archived`.
 */
export async function sendInWorkspaceProjectOnHost(
  host: Pick<Host, "features" | "call">,
  workspace: string,
  project: WorkspaceProjectEngineTarget,
  sendTask: (workspaceProjectId: string | null) => Promise<string>,
): Promise<string> {
  const attachProject = await ensureWorkspaceProjectOnHost(host, workspace, project);
  try {
    return await sendTask(attachProject ? project.id : null);
  } catch (error) {
    if (attachProject && isWorkspaceProjectMissingError(error)) {
      return await sendTask(null);
    }
    throw error;
  }
}

/**
 * Tasks view state in mobile web: Grouping (`Agrupar`) and Ordering (`Ordenar`) ONLY.
 * Folder and agent filters are stripped so legacy saved preferences never hide tasks.
 */
export function sanitizeTasksView(raw: unknown): SidebarView {
  const base = sanitizeSidebarView(raw);
  return {
    ...DEFAULT_SIDEBAR_VIEW,
    group: base.group,
    sort: base.sort,
    folders: [],
    agent: null,
  };
}
