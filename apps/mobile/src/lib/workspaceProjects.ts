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
  /** Legacy optional bots list preserved for tolerant parsing of older payloads. */
  botNames?: string[];
  sessionId?: string | null;
  sessionFolder?: string | null;
  sessionHost?: string | null;
  taskIds: string[];
  createdAt?: number;
  updatedAt?: number;
};

export type CreateWorkspaceProjectInput = {
  name: string;
  description?: string | null;
  icon?: ProjectIconId;
  color?: string | null;
  iconImage?: string | null;
  folderIds: string[];
  botNames?: string[];
};

export type UpdateWorkspaceProjectInput = {
  name?: string;
  description?: string | null;
  icon?: ProjectIconId;
  color?: string | null;
  iconImage?: string | null;
  folderIds?: string[];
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
  const sessionId = readOptionalString(raw.sessionId, raw.session_id);
  const sessionFolder =
    typeof raw.sessionFolder === "string"
      ? raw.sessionFolder
      : typeof raw.session_folder === "string"
        ? raw.session_folder
        : null;
  const sessionHost = readOptionalString(raw.sessionHost, raw.session_host);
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
    ...(botNames.length ? { botNames } : {}),
    ...(sessionId ? { sessionId } : {}),
    ...(sessionFolder !== null ? { sessionFolder } : {}),
    ...(sessionHost ? { sessionHost } : {}),
    taskIds,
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

/** Merges remote/engine projects with locally cached or edited projects, preserving icon/color/image and task links. */
export function mergeWorkspaceProjects(
  remote: readonly WorkspaceProject[] | null | undefined,
  local: readonly WorkspaceProject[] | null | undefined,
): WorkspaceProject[] {
  const byId = new Map<string, WorkspaceProject>();
  for (const item of remote ?? []) byId.set(item.id, item);
  for (const item of local ?? []) {
    const existing = byId.get(item.id);
    if (!existing) {
      byId.set(item.id, item);
    } else {
      const localNewer = (item.updatedAt ?? 0) > (existing.updatedAt ?? 0);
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

/**
 * Single-folder workdir fallback:
 * - When a Project has exactly 1 attached folder, target that folder directly.
 * - Otherwise (0 or >1 folders), target workspace root (`""`).
 */
export function projectTargetFolder(project: Pick<WorkspaceProject, "folderIds">): string {
  return project.folderIds.length === 1 ? project.folderIds[0] : "";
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
