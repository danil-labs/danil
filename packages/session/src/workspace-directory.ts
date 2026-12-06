/**
 * El directorio de workspaces de la persona (`GET /v1/workspaces`, todas sus páginas) en la web: una lectura por
 * persona y carga, compartida por los logos del riel (`workspace-assets.ts`) y los proyectos
 * (`workspace-projects.ts`).
 *
 * workspaces lo sirve en modo directorio: con el contexto de cualquier organización lista **todas** las membresías
 * de la persona (con `logo_url`/`logo_version`), y `engine_workspace_id` solo en las filas de la organización del
 * contexto (workspaces `src/service.ts` `listWorkspaces`, RLS `own_membership`/`own_account` de 011). Sin contexto
 * (ctx=none) responde vacío con `empty_reason: "no_organization"`, así que se pide con el contexto activo de esa
 * persona; las filas de otra organización se encuentran por su `account_id` (el riel lo trae del catálogo de
 * sesiones).
 */
import type { EdgeTransport } from "../../platform-client/src/edge.ts";
import { fetchKept, peekFresh, type QueryClient, queryKeys, STALE_MS } from "../../platform-client/src/queries.ts";
import { workspacesPagePath } from "../../platform-client/src/workspaces.ts";

export type WorkspaceDirectory = {
  /** Las filas de la persona de `context`; `null` si una página falla (no se guarda). */
  read(context: string, options?: { fresh?: boolean }): Promise<unknown[] | null>;
  /** Lo leído y vigente para la persona de `context`, sin pedir nada. */
  peek(context: string): unknown[] | undefined;
  /** Lo leído deja de valer (de la persona de `context`, o de todas). */
  forget(context?: string): void;
};

export function webWorkspaceDirectory(
  transport: EdgeTransport,
  queries: QueryClient,
  scope: { personOf: (context: string) => string | null; activeContext: () => string | null },
): WorkspaceDirectory {
  /** Sin persona conocida (pruebas, un contexto que no está en el conjunto) la llave es la del contexto. */
  const keyOf = (context: string) => queryKeys.directory(scope.personOf(context) ?? `context:${context}`);
  /** El contexto con que se pide: el activo si es de la misma persona (la organización que se está viendo). */
  const contextFor = (context: string) => {
    const person = scope.personOf(context);
    const active = scope.activeContext();
    return active && person && scope.personOf(active) === person ? active : context;
  };
  async function pages(context: string): Promise<unknown[] | null> {
    const items: unknown[] = [];
    const seen = new Set<string>();
    let cursor: string | null = null;
    try {
      do {
        const response = await transport.call(workspacesPagePath(cursor).slice(4), { headers: { "X-Danil-Session": context } });
        const body = (await response.json().catch(() => null)) as { items?: unknown; next_cursor?: unknown } | null;
        if (!Array.isArray(body?.items)) return null;
        items.push(...body.items);
        cursor = typeof body.next_cursor === "string" && body.next_cursor ? body.next_cursor : null;
        if (cursor && seen.has(cursor)) break;
        if (cursor) seen.add(cursor);
      } while (cursor);
    } catch {
      return null;
    }
    return items;
  }
  return {
    read: (context, options) => fetchKept(queries, {
      queryKey: keyOf(context),
      staleTime: STALE_MS.directory,
      fresh: options?.fresh,
      keep: (items) => items !== null,
      queryFn: () => pages(contextFor(context)),
    }),
    peek: (context) => peekFresh<unknown[]>(queries, keyOf(context), STALE_MS.directory),
    forget: (context) => void queries.invalidateQueries({ queryKey: context ? keyOf(context) : ["workspaces", "list"], refetchType: "none" }),
  };
}
