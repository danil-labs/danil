/**
 * Workspace Projects (`Proyectos`) for the mobile web app:
 * - Pure model, parsers, serializers, and merge logic come from
 *   `packages/platform-client/src/workspace-projects-model.ts` (zero Tauri/engine-client imports).
 * - Mobile-specific helpers: relative edge paths, local storage key, host/folder scoping,
 *   engine `workspace_projects_v1` materialization/sync, and Tasks view sanitization.
 *
 * No React Native imports: tested directly in Node.
 */
import { isAppCommand } from "@terminus/protocol";
import { DEFAULT_SIDEBAR_VIEW, type SidebarView, sanitizeSidebarView } from "@terminus/tasks";
import {
  WORKSPACE_PROJECTS_FEATURE,
  WORKSPACE_PROJECT_ID_RE,
  WORKSPACE_TASK_REF_RE,
  bareTaskRef,
  isValidWorkspaceProjectId,
  mergeWorkspaceProjects,
  normalizeTaskRef,
  parseWorkspaceProject,
  parseWorkspaceProjects,
  parseWorkspaceProjectsSnapshot,
  projectTargetFolder,
  workspaceProjectCreatePayload,
  workspaceProjectPath as v1WorkspaceProjectPath,
  workspaceProjectTaskPath as v1WorkspaceProjectTaskPath,
  workspaceProjectUpdatePayload,
  workspaceProjectsPath as v1WorkspaceProjectsPath,
  type CreateWorkspaceProjectInput,
  type UpdateWorkspaceProjectInput,
  type WorkspaceProject,
  type WorkspaceProjectsSnapshot,
} from "../../../../packages/platform-client/src/workspace-projects-model.ts";
import type { Host } from "./hosts.ts";

export {
  WORKSPACE_PROJECTS_FEATURE,
  WORKSPACE_PROJECT_ID_RE,
  WORKSPACE_TASK_REF_RE,
  bareTaskRef,
  isValidWorkspaceProjectId,
  mergeWorkspaceProjects,
  normalizeTaskRef,
  parseWorkspaceProject,
  parseWorkspaceProjects,
  parseWorkspaceProjectsSnapshot,
  projectTargetFolder,
  workspaceProjectCreatePayload,
  workspaceProjectUpdatePayload,
  type CreateWorkspaceProjectInput,
  type UpdateWorkspaceProjectInput,
  type WorkspaceProject,
  type WorkspaceProjectsSnapshot,
};

export type ProjectScopedTask = {
  id: string;
  host?: string;
  project_id?: string | null;
  workspace_project_id?: string | null;
};

const stripV1 = (path: string | null): string | null => (path?.startsWith("/v1/") ? path.slice(4) : path);

/** Relative `/v1` edge path for a workspace's projects collection by account workspace id. */
export function workspaceProjectsPath(accountWorkspaceId: string): string | null {
  return stripV1(v1WorkspaceProjectsPath(accountWorkspaceId));
}

/** Relative `/v1` edge path for a single Workspace Project (`PATCH /v1/workspaces/:id/projects/:projectId`). */
export function workspaceProjectPath(accountWorkspaceId: string, projectId: string): string | null {
  return stripV1(v1WorkspaceProjectPath(accountWorkspaceId, projectId));
}

/** Relative `/v1` edge path for binding a task to a Workspace Project (`PUT /v1/workspaces/:id/projects/tasks/:taskRef`). */
export function workspaceProjectTaskPath(accountWorkspaceId: string, taskRef: string): string | null {
  return stripV1(v1WorkspaceProjectTaskPath(accountWorkspaceId, taskRef));
}

/** Storage key for local workspace project fallback when edge/engine does not expose the route yet. */
export function projectsStorageKey(workspaceId: string): string {
  return `terminus.projects.${workspaceId}`.replace(/[^\w.-]/g, "_");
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
  const bare = bareTaskRef(task.id);
  if (
    project.sessionId &&
    (project.sessionId === task.id ||
      bareTaskRef(project.sessionId) === bare ||
      (task.host && project.sessionId === `${task.host}/${task.id}`))
  ) {
    return true;
  }
  if (!project.taskIds.length) return false;
  if (project.taskIds.includes(task.id)) return true;
  if (task.host && project.taskIds.includes(`${task.host}/${task.id}`)) return true;
  if (project.taskIds.some((id) => bareTaskRef(id) === bare)) return true;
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
