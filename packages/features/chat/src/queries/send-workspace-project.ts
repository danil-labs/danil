import { callEngine, type InvokeOptions } from "../../../../engine-client/src/client.ts";

export type SendMessageArgs = Record<string, unknown>;

export type SendMachineOptions = InvokeOptions & {
  headers?: { [key: string]: string };
};

export type EnsureWorkspaceProjectFn = (
  projectId: string,
  options?: SendMachineOptions,
) => Promise<boolean>;

const WORKSPACE_PROJECT_FALLBACK_KEYS = new Set([
  "workspace_projects.error.missing",
  "workspace_projects.error.archived",
]);

function matchesWorkspaceProjectErrorText(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (WORKSPACE_PROJECT_FALLBACK_KEYS.has(trimmed)) return true;
  for (const key of WORKSPACE_PROJECT_FALLBACK_KEYS) {
    if (trimmed.includes(key)) return true;
  }
  return false;
}

/**
 * True when an engine error indicates the requested Workspace Project does not exist
 * or is archived on that machine (`workspace_projects.error.missing` / `.archived`).
 */
export function isWorkspaceProjectMissingError(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current !== null && current !== undefined; depth++) {
    if (matchesWorkspaceProjectErrorText(current)) return true;
    if (typeof current !== "object") return false;
    const obj = current as Record<string, unknown>;
    if (
      matchesWorkspaceProjectErrorText(obj.clave) ||
      matchesWorkspaceProjectErrorText(obj.message_key) ||
      matchesWorkspaceProjectErrorText(obj.code) ||
      matchesWorkspaceProjectErrorText(obj.message) ||
      matchesWorkspaceProjectErrorText(obj.what)
    ) {
      return true;
    }
    if (obj.what && typeof obj.what === "object") {
      const what = obj.what as Record<string, unknown>;
      if (
        matchesWorkspaceProjectErrorText(what.clave) ||
        matchesWorkspaceProjectErrorText(what.message_key)
      ) {
        return true;
      }
    }
    current = obj.detail;
  }
  return false;
}

/**
 * Dispatches `send_message`, materializing the active Workspace Project on the target
 * machine first when it advertises `workspace_projects_v1`.
 *
 * Backward-compatibility fallback for engines that do not accept explicit `id` yet:
 * - If materialization fails, sends without `workspaceProjectId` / `workspace_project_id`.
 * - If `send_message` still fails with `workspace_projects.error.missing` or
 *   `workspace_projects.error.archived`, retries ONCE without `workspaceProjectId` /
 *   `workspace_project_id` while preserving `project`, `sources`, and `clientMessageId`.
 */
export async function sendMessageWithWorkspaceProject(params: {
  args: SendMessageArgs;
  options?: SendMachineOptions;
  workspaceProjectId: string | null;
  supportsWorkspaceProjects: boolean;
  ensureWorkspaceProject?: EnsureWorkspaceProjectFn;
  invoke?: typeof callEngine;
}): Promise<string> {
  const {
    args,
    options,
    workspaceProjectId,
    supportsWorkspaceProjects,
    ensureWorkspaceProject,
    invoke = callEngine,
  } = params;
  const canAttachProject = Boolean(workspaceProjectId && supportsWorkspaceProjects);
  let attachProject = canAttachProject;
  if (canAttachProject && workspaceProjectId && ensureWorkspaceProject) {
    attachProject = await ensureWorkspaceProject(workspaceProjectId, options).catch(() => false);
  }
  const payload = (withProject: boolean): SendMessageArgs =>
    withProject && workspaceProjectId
      ? {
          ...args,
          workspaceProjectId,
          workspace_project_id: workspaceProjectId,
        }
      : args;
  try {
    return await invoke<string>("send_message", payload(attachProject), options);
  } catch (error) {
    if (attachProject && isWorkspaceProjectMissingError(error)) {
      return await invoke<string>("send_message", payload(false), options);
    }
    throw error;
  }
}
