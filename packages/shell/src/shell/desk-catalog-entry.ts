/** Las filas del catálogo `GET /v1/workspaces` de un contexto de Desk, como las usa el riel (`session-groups.ts`). */
import type { Workspace } from "../../../platform-client/src/workspaces.ts";

export type DeskCatalogEntry = { id: string; accountId: string; org: string; name: string; allowsPersonal: boolean; personalOnly: boolean };
export function workspaceAllowsPersonal(row: Pick<Workspace, "runs_on" | "placement"> | null | undefined): boolean {
  if (Array.isArray(row?.runs_on) && row.runs_on.length > 0) return row.runs_on.includes("personal");
  return true;
}
export function workspacePersonalOnly(row: Pick<Workspace, "runs_on" | "placement"> | null | undefined): boolean {
  if (Array.isArray(row?.runs_on) && row.runs_on.length > 0) return row.runs_on.includes("personal") && !row.runs_on.includes("cloud");
  return row?.placement?.kind === "member_computer";
}
export function toDeskCatalogEntry(row: Workspace, org: string): DeskCatalogEntry | null {
  const id = row.engine_workspace_id;
  const accountId = typeof row.id === "string" ? row.id : typeof row.id === "number" ? String(row.id) : "";
  if (row.org !== org || typeof id !== "string" || !id || !accountId) return null;
  return {
    id,
    accountId,
    org,
    name: typeof row.name === "string" && row.name.trim() ? row.name : id,
    allowsPersonal: workspaceAllowsPersonal(row),
    personalOnly: workspacePersonalOnly(row),
  };
}
