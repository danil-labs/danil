import { createResource } from "solid-js";
import { sessionWorkspaceCatalog } from "../../../../platform-client/src/workspaces.ts";
import type { GrupoDelRiel } from "../model/sessions-port.ts";

type Send = (context: string, method: string, path: string) => Promise<{ status: number; body?: unknown }>;

/** El rol que trae la fila del riel para ese workspace; `undefined` si el catálogo del riel no lo dice. */
export function railWorkspaceRole(group: GrupoDelRiel, workspace: string): string | undefined {
  const role = group.available?.find((row) => row.id === workspace)?.role;
  return typeof role === "string" && role ? role : undefined;
}

/**
 * Respaldo transitorio: el catálogo de `GET /v1/workspaces`, leído una vez por contexto y guardado
 * (no se relee en cada carga, reintento ni `harness:workspace`). Solo se guarda una lectura buena, y
 * caduca a los `CATALOG_TTL_MS` para no sostener un rol viejo tras un cambio de membresía o de sesión.
 * Se retira cuando `GET /v1/identity/sessions/catalog` traiga `role`.
 */
const CATALOG_TTL_MS = 5 * 60_000;
type Catalog = ReturnType<typeof sessionWorkspaceCatalog>;
const catalogs = new Map<string, { at: number; rows: Catalog }>();
function contextCatalog(send: Send, context: string): Catalog {
  const cached = catalogs.get(context);
  if (cached && Date.now() - cached.at < CATALOG_TTL_MS) return cached.rows;
  const rows = sessionWorkspaceCatalog(send, context).catch(() => null);
  const entry = { at: Date.now(), rows };
  catalogs.set(context, entry);
  void rows.then((read) => { if (!read && catalogs.get(context) === entry) catalogs.delete(context); });
  return rows;
}

/**
 * El rol de la persona en el workspace. Se reutiliza el catálogo del riel del shell (Desk ya lo
 * lee de `GET /v1/workspaces`); solo cuando esa fila no trae el rol (el riel web sale de
 * `GET /v1/identity/sessions/catalog`, que no lo lleva) se usa `contextCatalog`. Si eso falla o
 * no trae el workspace, `null`: rol desconocido, nunca el de la organización. `undefined` mientras lee.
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
    const rail = railWorkspaceRole(g, w);
    if (rail) return rail;
    // Mientras lee: `undefined` (el botón espera sin decir «no pudimos confirmar tu rol»).
    return read.state === "ready" ? read() : read.state === "errored" ? null : undefined;
  };
}
