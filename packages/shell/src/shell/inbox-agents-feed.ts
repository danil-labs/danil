import { createEffect, createMemo, createSignal, onCleanup } from "solid-js";

export type InboxAgentsContext = { contextId?: string | null; orgId: string | null; workspaceId: string | null };
type ListInboxAgents<Agent> = (options: { context?: string | null; workspaceId?: string | null; signal?: AbortSignal }) => Promise<Agent[]>;

/**
 * Los agentes del Inbox en el dock (`GET /v1/agents/definitions`): se piden una vez por (contexto,
 * organización, workspace) y otra solo con `refresh` (`danil:inbox-agents-changed`). Sin organización o
 * sin workspace no hay a quién pedirlos (el borde respondería 403): la lista queda vacía. La relectura de
 * 10 s del dock es del motor (archivos `.agents/`), no de esta lista.
 */
export function watchInboxAgents<Agent>(context: () => InboxAgentsContext, refresh: () => unknown, list: ListInboxAgents<Agent>) {
  const [agents, setAgents] = createSignal<Agent[]>([]);
  // Otras señales del riel recalculan el contexto: solo un cambio de contexto, organización o workspace vuelve a pedir.
  const current = createMemo(context, undefined, {
    equals: (a, b) => a.contextId === b.contextId && a.orgId === b.orgId && a.workspaceId === b.workspaceId,
  });
  createEffect(() => {
    const { contextId, orgId, workspaceId } = current();
    void refresh();
    if (!orgId || !workspaceId) {
      setAgents([]);
      return;
    }
    const controller = new AbortController();
    onCleanup(() => controller.abort());
    void list({ context: contextId, workspaceId, signal: controller.signal }).then((found) => {
      if (!controller.signal.aborted) setAgents(found);
    });
  });
  return agents;
}
