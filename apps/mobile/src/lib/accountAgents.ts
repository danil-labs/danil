import { useEffect, useMemo, useSyncExternalStore } from "react";
import {
  agentEntryKey,
  agentPackagesController,
  packageTextKey,
  repoAgentsMissingFrom,
  resolveAgentLevels,
  BUSINESS_AGENT_PACKAGE,
  type RepoAgent,
} from "../../../../packages/features/settings/src/agent-packages.ts";
import { useAccount } from "./account";
import type { Agent } from "./engine";
import { hasKey, t } from "./i18n";

/** El transporte del borde ya pone el contexto activo; la ruta solo pide uno no vacío. */
const ACTIVE_CONTEXT = "active";
const NONE: readonly RepoAgent[] = [];

/**
 * Los agentes del repo `.agents/` del workspace en la cuenta (`GET /v1/workspaces/:ws/agents/files`):
 * la lista del workspace no depende de que la máquina ya los haya sincronizado. Un paquete solo los
 * instaló; son agentes del workspace como los demás (Alejandro, 2026-11-30).
 */
export function useAccountAgents(workspace: string | null): readonly RepoAgent[] {
  const { plane } = useAccount();
  const send = plane.workspaceAgents;
  const controller = useMemo(() => agentPackagesController(), []);
  useEffect(() => () => controller.dispose(), [controller]);
  useEffect(() => {
    controller.setScope(send && workspace ? { context: ACTIVE_CONTEXT, workspace, send, role: null } : null);
  }, [controller, send, workspace]);
  const state = useSyncExternalStore(controller.subscribe, controller.get, controller.get);
  return state.view?.kind === "ready" ? state.view.agents : NONE;
}

/** La marca de su paquete («Danil Business»), con los textos del catálogo del teléfono. */
export function packageMark(name: string | null | undefined): string | null {
  if (!name) return null;
  const key = packageTextKey({ ...BUSINESS_AGENT_PACKAGE, name }, "title");
  return hasKey(key) ? t(key) : name;
}

/**
 * Los agentes de los tres niveles juntos: los que listan las máquinas más los del repo de la cuenta
 * (nivel `workspace`) que todavía no listan. Una entrada por nombre: gana el más específico
 * (repo > proyecto > workspace, `resolveAgentLevels`); los tapados quedan en `alsoIn` del que gana.
 */
export function withAccountAgents(agents: readonly Agent[], repo: readonly RepoAgent[]): Agent[] {
  const fromRepo = new Map(repo.map((a) => [a.name, a.package] as const));
  const listed = agents.map((agent) => (agent.package || agent.origin !== "workspace" || !fromRepo.get(agent.name) ? agent : { ...agent, package: fromRepo.get(agent.name) }));
  const missing = repoAgentsMissingFrom(repo, listed.map((agent) => agentEntryKey(agent.origin ?? "repo", agent.name))).map((agent): Agent => ({
    name: agent.name,
    description: packageMark(agent.package),
    status: "asleep",
    liveTasks: 0,
    minutesSinceLastTurn: null,
    workspace: true,
    places: [],
    package: agent.package,
    origin: "workspace",
  }));
  const resolved = resolveAgentLevels([...listed, ...missing].map((agent) => ({
    name: agent.name,
    origin: agent.origin ?? "repo",
    shadowedBy: agent.shadowedBy ?? null,
    package: agent.package ?? null,
    item: agent,
  })));
  return resolved.shown.map((entry) => {
    const alsoIn = (resolved.shadowed.get(entry.name) ?? []).map((other) => ({ origin: other.origin, package: other.package }));
    return alsoIn.length ? { ...entry.item, alsoIn } : entry.item;
  });
}

const originLabel = (origin: NonNullable<Agent["origin"]>) => t(`agents.origin.${origin}`);

/** Su nivel para la tarjeta («Workspace · Danil Business»); `null` sin nivel conocido. */
export function agentLevelText(agent: Pick<Agent, "origin" | "package">): string | null {
  if (!agent.origin) return null;
  return [originLabel(agent.origin), agent.origin === "workspace" ? packageMark(agent.package) : null].filter(Boolean).join(" · ");
}

/** «También definido en Workspace (Danil Business), tapado por Repo»: lo que este agente tapa, para su detalle. */
export function agentAlsoDefined(agent: Pick<Agent, "origin" | "alsoIn">): string | null {
  if (!agent.origin || !agent.alsoIn?.length) return null;
  const levels = agent.alsoIn.map((other) => {
    const mark = packageMark(other.package);
    return mark ? `${originLabel(other.origin)} (${mark})` : originLabel(other.origin);
  }).join(", ");
  return t("agents.also_defined", { levels, winner: originLabel(agent.origin) });
}
