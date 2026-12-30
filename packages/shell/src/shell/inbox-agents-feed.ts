import { createEffect, createMemo, createSignal, onCleanup } from "solid-js";

export type InboxAgentsContext = { contextId?: string | null; orgId: string | null; workspaceId: string | null };
type ListInboxAgents<Agent> = (options: { context?: string | null; workspaceId?: string | null; signal?: AbortSignal }) => Promise<Agent[]>;

/**
 * Los agentes declarados en el dock (leídos a través del proveedor inyectado con el `context` de la sesión):
 * se piden una vez por (contexto, organización, workspace) y otra solo con `refresh` (`danil:inbox-agents-changed`).
 * Sin organización o sin workspace no hay a quién pedirlos (el borde respondería 403): la lista queda vacía.
 * La relectura de 10 s del dock es del motor (archivos `.agents/`), no de esta lista.
 */
export function watchInboxAgents<Agent>(context: () => InboxAgentsContext, refresh: () => unknown, list: ListInboxAgents<Agent>) {
  const [agents, setAgents] = createSignal<Agent[]>([]);
  // Otras señales del riel recalculan el contexto: solo un cambio de organización o workspace vuelve a pedir.
  const current = createMemo(context, undefined, { equals: (a, b) => (a.contextId ?? null) === (b.contextId ?? null) && a.orgId === b.orgId && a.workspaceId === b.workspaceId });
  createEffect(() => {
    const { contextId, orgId, workspaceId } = current();
    void refresh();
    if (!orgId || !workspaceId) {
      setAgents([]);
      return;
    }
    const controller = new AbortController();
    onCleanup(() => controller.abort());
    void list({ context: contextId ?? null, workspaceId, signal: controller.signal })
      .then((found) => {
        if (!controller.signal.aborted) setAgents(found);
      })
      // Un fallo (o el aborto al cambiar de contexto) deja la lista como estaba, sin rechazo suelto.
      .catch(() => {});
  });
  return agents;
}
