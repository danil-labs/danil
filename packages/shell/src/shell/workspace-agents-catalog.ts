import { createMemo, createSignal } from "solid-js";
import type { HandlerDefinition } from "../../../ui/src/lib/model";
import { displayWorkspaceContext } from "../../../session/src/workspace-context.ts";
import { resolveAccountGroup } from "../../../features/settings/src/model/account-plan.ts";
import { accountAgentIcon, agentOrigin, declaredIcon, type PackagesScope, type PackagesView } from "../../../features/settings/src/agent-packages.ts";
import { createAgentPackages } from "../../../features/settings/src/queries/agent-packages-store.ts";
import { sessionRailState } from "./session-groups";

/**
 * El repo `.agents/` del workspace en la cuenta (Artifacts): sus paquetes, sus agentes y el ícono que
 * declara el `agent.json` de cada uno. No depende de que una máquina lo haya sincronizado. El estado es
 * uno por (contexto, workspace) (`acquireAgentPackages`): el riel, la celda del chat y Configuración
 * comparten la misma lectura.
 */
/** El catálogo del workspace abierto en la ventana: lo usa quien no tiene uno propio (projects, por su puerto). */
const [deLaVentana, setDeLaVentana] = createSignal<(() => PackagesView | null) | null>(null);

/**
 * El ícono de un agente con la regla única (`declaredIcon`) sobre el catálogo de la ventana: el del motor y,
 * sin él, el de su `agent.json` en la cuenta. Con su declaración (`definition`), respeta su nivel; sin ella
 * (solo el nombre de una tarea), cuenta como del workspace.
 */
export function windowAgentIcon(name: string, engineIcon: string | null | undefined, definition?: HandlerDefinition | null): string | null {
  return declaredIcon(engineIcon, accountAgentIcon(deLaVentana()?.(), name), definition ? agentOrigin(definition) : null);
}

/** `window`: es el del workspace abierto en la ventana (uno solo, el de la celda del chat). */
export function createWorkspaceAgentsCatalog(workspace: () => string | null | undefined, { window = false } = {}) {
  const scope = createMemo<PackagesScope | null>(() => {
    const rail = sessionRailState();
    const id = workspace();
    if (!rail || !id) return null;
    const group = resolveAccountGroup(rail.groups(), { workspace: id, context: displayWorkspaceContext() });
    if (!group) return null;
    return { context: group.context_id, workspace: id, role: null, send: (context, method, path, body, key) => rail.sessions.send(context, method, path, body, key) };
  }, null, { equals: (a, b) => a?.context === b?.context && a?.workspace === b?.workspace });
  const packages = createAgentPackages(scope);
  if (window) setDeLaVentana(() => packages.view);
  return { packages, accountIcon: (name: string) => accountAgentIcon(packages.view(), name) };
}
