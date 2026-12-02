import { runsWorkspace, type WorkspaceHost } from "../../../features/machines/src/model/runs-workspace.ts";

export type SelectableProjectMachine = WorkspaceHost & {
  id: string;
  local: boolean;
  active: boolean;
};

/**
 * Computes machines available to run a Workspace Project in the current surface.
 * Matches `MachinePicker.tsx`: Desktop includes local + remote machines that run
 * the workspace; Web excludes `local`.
 */
export function selectableProjectMachines<M extends SelectableProjectMachine>(
  all: readonly M[],
  nativeWindow: boolean,
): M[] {
  return all.filter((m) => (!nativeWindow ? !m.local : true) && runsWorkspace(m));
}

/**
 * Resolves the pre-selected machine id when opening New/Edit Project:
 * 1. `projectMachineId` (when editing, if still present in `options`)
 * 2. `currentRunOnId` (workspace's current `runOn` machine, if present)
 * 3. Active machine (`m.active`)
 * 4. First available option (`options[0]`)
 */
export function resolveInitialProjectMachineId(
  options: readonly Pick<SelectableProjectMachine, "id" | "active">[],
  projectMachineId?: string | null,
  currentRunOnId?: string | null,
): string | null {
  if (options.length === 0) return null;
  if (projectMachineId && options.some((m) => m.id === projectMachineId)) {
    return projectMachineId;
  }
  if (currentRunOnId && options.some((m) => m.id === currentRunOnId)) {
    return currentRunOnId;
  }
  return options.find((m) => m.active)?.id ?? options[0]?.id ?? null;
}
