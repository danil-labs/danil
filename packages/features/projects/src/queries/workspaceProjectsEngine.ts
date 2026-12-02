import { callEngine, type InvokeOptions } from "../../../../engine-client/src/client.ts";
import {
  WORKSPACE_PROJECTS_FEATURE,
  type WorkspaceProject,
} from "../../../../platform-client/src/workspace-projects.ts";
import type { Machine } from "../../../../ui/src/lib/machine.ts";

export type WorkspaceProjectMachineOptions = InvokeOptions & {
  headers?: { [key: string]: string };
};

export type EngineCall = typeof callEngine;

type WorkspaceProjectEngineTarget = Pick<
  WorkspaceProject,
  "id" | "name" | "folderIds" | "icon" | "color" | "iconImage"
>;

const ALREADY_EXISTS_PATTERN = /already[_\s-]?exists|conflict|duplicate/i;
const MISSING_PROJECT_KEYS = new Set([
  "workspace_projects.error.missing",
  "workspace_projects.error.archived",
]);

function matchesError(value: unknown, test: (text: string) => boolean): boolean {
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

function isAlreadyExistsError(error: unknown): boolean {
  return matchesError(error, (text) => ALREADY_EXISTS_PATTERN.test(text));
}

function isMissingProjectError(error: unknown): boolean {
  return matchesError(error, (text) => {
    const trimmed = text.trim();
    if (MISSING_PROJECT_KEYS.has(trimmed)) return true;
    for (const key of MISSING_PROJECT_KEYS) {
      if (trimmed.includes(key)) return true;
    }
    return false;
  });
}

export function workspaceProjectEnginePayload(wp: WorkspaceProjectEngineTarget) {
  return {
    id: wp.id,
    name: wp.name,
    folders: wp.folderIds,
    icon: wp.icon ?? null,
    color: wp.color ?? null,
    iconImage: wp.iconImage ?? null,
  };
}

/**
 * Ensures `<ws>/workspace_projects/<id>/` exists on the target machine's `danil-engine`.
 * Returns `true` when the engine accepted the project with the exact `wp.id` (or already
 * has it); returns `false` if the engine does not accept explicit `id` yet or fails so
 * callers can gracefully fall back without breaking message sending or cloud CRUD.
 */
export async function ensureWorkspaceProjectOnMachine(
  wp: WorkspaceProjectEngineTarget,
  options?: WorkspaceProjectMachineOptions,
  invoke: EngineCall = callEngine,
): Promise<boolean> {
  if (!wp.id || !wp.name) return false;
  try {
    const result = await invoke<unknown>(
      "create_workspace_project",
      workspaceProjectEnginePayload(wp),
      options,
    );
    if (result && typeof result === "object" && !Array.isArray(result)) {
      const raw = result as { id?: unknown; project?: { id?: unknown } };
      const returnedId =
        typeof raw.id === "string"
          ? raw.id.trim()
          : typeof raw.project?.id === "string"
            ? raw.project.id.trim()
            : "";
      if (returnedId && returnedId !== wp.id) return false;
    }
    return true;
  } catch (error) {
    return isAlreadyExistsError(error);
  }
}

/** Best-effort sync of a Workspace Project update to the target machine's engine. */
export async function syncWorkspaceProjectUpdateOnMachine(
  wp: WorkspaceProjectEngineTarget,
  options?: WorkspaceProjectMachineOptions,
  invoke: EngineCall = callEngine,
): Promise<boolean> {
  if (!wp.id || !wp.name) return false;
  try {
    await invoke<unknown>("update_workspace_project", workspaceProjectEnginePayload(wp), options);
    return true;
  } catch (error) {
    if (isMissingProjectError(error)) {
      return ensureWorkspaceProjectOnMachine(wp, options, invoke);
    }
    return false;
  }
}

/** Best-effort sync of a Workspace Project archive/delete to the target machine's engine. */
export async function syncWorkspaceProjectDeleteOnMachine(
  id: string,
  options?: WorkspaceProjectMachineOptions,
  invoke: EngineCall = callEngine,
): Promise<boolean> {
  if (!id) return false;
  try {
    await invoke<unknown>("delete_workspace_project", { id }, options);
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolves the currently selected/default target machine options when it is online
 * and advertises `workspace_projects_v1` so background CRUD sync never wakes an
 * offline VM or breaks against an older engine.
 */
export function resolveOnlineWorkspaceProjectsMachine(
  machines: readonly Pick<Machine, "id" | "local" | "active" | "on" | "features">[],
  preferredMachineId: string | null | undefined,
): WorkspaceProjectMachineOptions | null {
  const target =
    (preferredMachineId ? machines.find((m) => m.id === preferredMachineId) : undefined) ??
    machines.find((m) => m.active) ??
    machines.find((m) => m.local);
  if (!target || target.on === false) return null;
  if (!target.features?.includes(WORKSPACE_PROJECTS_FEATURE)) return null;
  return { headers: { "x-terminus-machine": target.id } };
}
