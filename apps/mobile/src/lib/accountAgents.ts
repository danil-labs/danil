import { useEffect, useState, useSyncExternalStore } from "react";
import {
  acquireAgentPackages,
  agentEntryKey,
  describeAlsoIn,
  packageAgentLabelKey,
  packageMarkKey,
  type AgentPackagesController,
  type AgentPackagesSnapshot,
  type PackagesScope,
  type RepoAgent,
} from "../../../../packages/features/settings/src/agent-packages.ts";
import type { WorkspaceAgentsSend } from "../../../../packages/platform-client/src/workspace-agents.ts";
import { useAccount } from "./account";
import type { Agent } from "./engine";
import { hasKey, t } from "./i18n";

/** El transporte del borde ya pone el contexto activo; la ruta solo pide uno no vacío. */
export const ACTIVE_CONTEXT = "active";
const NONE: readonly RepoAgent[] = [];
const EMPTY: AgentPackagesSnapshot = { view: null, role: null, installing: false, notice: null, noticeCode: null, descriptions: {} };
const idle = { subscribe: () => () => {}, get: () => EMPTY };

/**
 * El estado de los paquetes y agentes del repo `.agents/` de un workspace, compartido entre el
 * proveedor de workspaces y la pantalla de paquetes (`acquireAgentPackages`): una sola lectura.
 */
export function useAgentPackagesState(workspace: string | null, send: WorkspaceAgentsSend | undefined): { controller: AgentPackagesController | null; state: AgentPackagesSnapshot } {
  const [controller, setController] = useState<AgentPackagesController | null>(null);
  useEffect(() => {
    if (!send || !workspace) {
      setController(null);
      return;
    }
    const scope: PackagesScope = { context: ACTIVE_CONTEXT, workspace, send, role: null };
    const held = acquireAgentPackages(scope);
    setController(held.controller);
    return () => held.release();
  }, [workspace, send]);
  const source = controller ?? idle;
  const state = useSyncExternalStore(source.subscribe, source.get, source.get);
  return { controller, state };
}

/**
 * Los agentes del repo `.agents/` del workspace en la cuenta (`GET /v1/workspaces/:ws/agents/files`):
 * la lista del workspace no depende de que la máquina ya los haya sincronizado.
 */
export function useAccountAgents(workspace: string | null): readonly RepoAgent[] {
  const { plane } = useAccount();
  const { state } = useAgentPackagesState(workspace, plane.workspaceAgents);
  return state.view?.kind === "ready" ? state.view.agents : NONE;
}

/** La marca de su paquete («Danil Business»), solo para un paquete conocido. */
export function packageMark(name: string | null | undefined): string | null {
  const key = packageMarkKey(name);
  return key && hasKey(key) ? t(key) : null;
}

/** La clave de una entrada en las listas: el mismo nombre en dos niveles no choca. */
export const agentListKey = (agent: Pick<Agent, "origin" | "name" | "project">) => agentEntryKey(agent.origin ?? null, agent.name, agent.project ?? null);

const originLabel = (origin: NonNullable<Agent["origin"]>) => t(`agents.origin.${origin}`);

/** Nombre visible de un agente: perfil personalizado, etiqueta de su paquete conocido o su nombre técnico. */
export function agentDisplayName(agent: Pick<Agent, "name" | "displayName" | "package">): string {
  const custom = agent.displayName?.trim();
  if (custom) return custom;
  const key = packageAgentLabelKey(agent.package, agent.name);
  return key && hasKey(key) ? t(key) : agent.name;
}

/** Su marca de paquete («Danil Business») si pertenece a uno; el nivel no se muestra como etiqueta de clase. */
export function agentLevelText(agent: Pick<Agent, "origin" | "package">): string | null {
  return packageMark(agent.package);
}

/** Lo que dice la tarjeta bajo el nombre: aún sin sincronizar, lo mismo que la ventana. */
export const agentPendingText = (agent: Pick<Agent, "pendingSync">) => (agent.pendingSync ? t("agents.pending_sync") : null);

/** «También definido en Workspace (Danil Business), tapado por Repo»: lo que este agente tapa, para su detalle. */
export function agentAlsoDefined(agent: Pick<Agent, "origin" | "alsoIn">): string | null {
  return describeAlsoIn({ origin: agent.origin ?? null, alsoIn: agent.alsoIn ?? [] }, {
    origin: originLabel,
    mark: packageMark,
    line: (levels, winner) => t("agents.also_defined", { levels, winner }),
  });
}
