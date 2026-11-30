import { createMemo } from "solid-js";
import { displayWorkspaceContext } from "../../../session/src/workspace-context.ts";
import { resolveAccountGroup } from "../../../features/settings/src/model/account-plan.ts";
import { accountAgentIcon, type PackagesScope } from "../../../features/settings/src/agent-packages.ts";
import { createAgentPackages } from "../../../features/settings/src/queries/agent-packages-store.ts";
import { sessionRailState } from "./session-groups";

/**
 * El repo `.agents/` del workspace en la cuenta (Artifacts): sus paquetes, sus agentes y el ícono que
 * declara el `agent.json` de cada uno. No depende de que una máquina lo haya sincronizado. El estado es
 * uno por (contexto, workspace) (`acquireAgentPackages`): el riel, la celda del chat y Configuración
 * comparten la misma lectura.
 */
export function createWorkspaceAgentsCatalog(workspace: () => string | null | undefined) {
  const scope = createMemo<PackagesScope | null>(() => {
    const rail = sessionRailState();
    const id = workspace();
    if (!rail || !id) return null;
    const group = resolveAccountGroup(rail.groups(), { workspace: id, context: displayWorkspaceContext() });
    if (!group) return null;
    return { context: group.context_id, workspace: id, role: null, send: (context, method, path, body, key) => rail.sessions.send(context, method, path, body, key) };
  }, null, { equals: (a, b) => a?.context === b?.context && a?.workspace === b?.workspace });
  const packages = createAgentPackages(scope);
  return { packages, accountIcon: (name: string) => accountAgentIcon(packages.view(), name) };
}
