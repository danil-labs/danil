import { leerPref } from "../../../../session/src/prefs";
import { displayWorkspaceContext } from "../../../../session/src/workspace-context.ts";
import { type SliceChange } from "./router";
import { refetchMachines } from "./store";

/** Tell every list of the window to read again: the machines behind it changed. */
export function refresh() {
  for (const name of ["harness:workspace-name", "harness:sources", "harness:tasks-changed", "harness:service-resync"]) {
    window.dispatchEvent(new CustomEvent(name));
  }
  void refetchMachines();
}

/**
 * The router restored the organization the window had confirmed before it existed: the open
 * workspace is listed again through it, so the window shows and reads that organization.
 */
export function relistRestoredContext(active: string | null) {
  if (active && active !== displayWorkspaceContext()) window.dispatchEvent(new CustomEvent("harness:workspace-relisted"));
}

/** Another machine's slice changed: the window rereads just that. */
export function slicesChanged(changes: SliceChange[]) {
  if (changes.includes("workspaces")) window.dispatchEvent(new CustomEvent("harness:workspace-name"));
  window.dispatchEvent(new CustomEvent("harness:machine-slices", { detail: { changes } }));
  if (changes.includes("attention")) window.dispatchEvent(new CustomEvent("harness:service-resync"));
}

/** The machine picked in «Ejecutar en» for `workspace` (`store.ts`), remembered per workspace. */
export const pickedFor = (workspace: string | null) => (workspace ? (leerPref<Record<string, string>>("machines.run_on", {})[workspace] ?? null) : null);
