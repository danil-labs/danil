import { createMemo, createSignal, onCleanup } from "solid-js";
import { t } from "../../../ui/src/lib/i18n";
import type { HandlerDefinition } from "../../../ui/src/lib/model";
import { lastRoster } from "../../../ui/src/lib/handlerRoster.ts";
import { displayWorkspaceContext } from "../../../session/src/workspace-context.ts";
import { resolveAccountGroup } from "../../../features/settings/src/model/account-plan.ts";
import { accountAgentIcon, accountAgentPackage, agentOrigin, declaredIcon, packageAgentLabelKey, type AgentOrigin, type PackagesScope, type PackagesView } from "../../../features/settings/src/agent-packages.ts";
import { createAgentPackages } from "../../../features/settings/src/queries/agent-packages-store.ts";
import { sessionRailState } from "./session-groups";

/**
 * El catálogo del workspace abierto en la ventana. Lo registra quien la tiene (la celda del chat, una por
 * ventana) y lo suelta al desmontarse; lo leen quienes no tienen uno propio (projects, por su puerto).
 */
const [deLaVentana, setDeLaVentana] = createSignal<(() => PackagesView | null) | null>(null);

/** El nivel del agente que gana con ese nombre en la carpeta (repo > proyecto > workspace), de su lista; `null` sin ella. */
function levelIn(name: string, project: string | null | undefined): AgentOrigin | null {
  const levels = (lastRoster(project ?? "") ?? []).filter((agent) => agent.name === name).map(agentOrigin);
  return (["repo", "project", "workspace"] as const).find((origin) => levels.includes(origin)) ?? null;
}

/**
 * El ícono de un agente en la ventana: la única función para el chat, las tareas, las pestañas, la tarjeta
 * al pasar por encima y la carpeta. Aplica `declaredIcon` (el del motor y, sin él, el de su `agent.json` en la
 * cuenta) con su nivel: el de su declaración (`definition`) o, sin ella, el del que gana con ese nombre en la
 * carpeta (`project`). Un agente de repo o de proyecto no toma el ícono del del workspace con su nombre.
 */
export function windowAgentIcon(name: string, engineIcon: string | null | undefined, project?: string | null, definition?: HandlerDefinition | null): string | null {
  return declaredIcon(engineIcon, accountAgentIcon(deLaVentana()?.(), name), definition ? agentOrigin(definition) : levelIn(name, project));
}

/**
 * El nombre visible de un agente en la ventana: el de su perfil si la persona lo renombró, o el nombre
 * traducido de su paquete conocido cuando es del workspace (un agente de repo o proyecto conserva su nombre).
 */
export function windowAgentDisplayName(name: string, profileDisplayName: string | null | undefined, project?: string | null, definition?: HandlerDefinition | null): string {
  const custom = profileDisplayName?.trim();
  if (custom) return custom;
  const origin = definition ? agentOrigin(definition) : levelIn(name, project);
  if (origin === "repo" || origin === "project") return name;
  const pkg = definition?.package ?? accountAgentPackage(deLaVentana()?.(), name);
  const key = packageAgentLabelKey(pkg, name);
  return key ? t(`settings.${key}`) : name;
}

/**
 * El repo `.agents/` del workspace en la cuenta (Artifacts): sus paquetes, sus agentes y el ícono que
 * declara el `agent.json` de cada uno. No depende de que una máquina lo haya sincronizado. El estado es
 * uno por (contexto, workspace) (`acquireAgentPackages`): el riel, la celda del chat y Configuración
 * comparten la misma lectura. `window`: es el de la ventana (`windowAgentIcon`).
 */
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
  if (window) {
    const view = packages.view;
    setDeLaVentana(() => view);
    onCleanup(() => {
      if (deLaVentana() === view) setDeLaVentana(null);
    });
  }
  return {
    packages,
    ready: () => scope() === null || packages.view() !== null,
    accountIcon: (name: string) => accountAgentIcon(packages.view(), name),
  };
}
