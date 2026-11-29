import { sessionWorkspaceCatalog } from "../../../../platform-client/src/workspaces.ts";
import type { PackagesScope } from "./agent-packages.ts";

/** El rol de la persona en ese workspace (`GET /v1/workspaces`); sin la fila, el de su organización. */
export async function workspaceRole(scope: PackagesScope): Promise<string | null> {
  try {
    const rows = await sessionWorkspaceCatalog(
      (context, method, path) => scope.send(context, method as "GET", path),
      scope.context,
    );
    const row = rows?.find((item) => {
      const w = item as { id?: unknown; engine_workspace_id?: unknown };
      return w.engine_workspace_id === scope.workspace || w.id === scope.workspace;
    }) as { role?: unknown } | undefined;
    if (typeof row?.role === "string" && row.role) return row.role;
  } catch {
    // Sin catálogo se usa el rol de la organización.
  }
  return scope.groupRole;
}
