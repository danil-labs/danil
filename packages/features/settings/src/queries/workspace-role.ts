import { createResource } from "solid-js";
import { sessionWorkspaceCatalog, type Workspace } from "../../../../platform-client/src/workspaces.ts";
import type { GrupoDelRiel } from "../model/sessions-port.ts";

type Send = (context: string, method: string, path: string) => Promise<{ status: number; body?: unknown }>;

/** El rol que trae la fila del riel para ese workspace; `undefined` si el catálogo del riel no lo dice. */
export function railWorkspaceRole(group: GrupoDelRiel, workspace: string): string | undefined {
  const role = group.available?.find((row) => row.id === workspace)?.role;
  return typeof role === "string" && role ? role : undefined;
}

/**
 * Respaldo transitorio: el catálogo de `GET /v1/workspaces`, leído una vez por contexto y guardado
 * (no se relee en cada carga, reintento ni `harness:workspace`). Solo se guarda una lectura buena.
 * Se retira cuando `GET /v1/identity/sessions/catalog` traiga `role`.
 */
const catalogs = new Map<string, Promise<Workspace[] | null>>();
function contextCatalog(send: Send, context: string): Promise<Workspace[] | null> {
  let pending = catalogs.get(context);
  if (!pending) {
    pending = sessionWorkspaceCatalog(send, context).catch(() => null);
    catalogs.set(context, pending);
    void pending.then((rows) => { if (!rows) catalogs.delete(context); });
  }
  return pending;
}

/**
 * El rol de la persona en el workspace. Se reutiliza el catálogo del riel del shell (Desk ya lo
 * lee de `GET /v1/workspaces`); solo cuando esa fila no trae el rol (el riel web sale de
 * `GET /v1/identity/sessions/catalog`, que no lo lleva) se usa `contextCatalog`. Si eso falla o
 * no trae el workspace, `null`: rol desconocido, nunca el de la organización.
 */
export function createWorkspaceRole(group: () => GrupoDelRiel | null, workspace: () => string | null, send: () => Send | null) {
  // La clave es texto: el riel cambia sus grupos a menudo y eso no debe volver a leer.
  const [read] = createResource(
    () => {
      const g = group();
      const w = workspace();
      return g && w && send() && railWorkspaceRole(g, w) === undefined ? `${g.context_id}\u0000${w}` : false;
    },
    async (key) => {
      const [context, id] = key.split("\u0000");
      const call = send();
      const rows = call ? await contextCatalog(call, context) : null;
      const role = rows?.find((row) => row.engine_workspace_id === id || row.id === id)?.role;
      return typeof role === "string" && role ? role : null;
    },
  );
  return () => {
    const g = group();
    const w = workspace();
    if (!g || !w) return null;
    return railWorkspaceRole(g, w) ?? (read.state === "ready" ? read() : null);
  };
}
