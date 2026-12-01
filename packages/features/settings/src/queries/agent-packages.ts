import {
  readWorkspaceAgentsFile,
  seedWorkspaceAgents,
  workspaceAgentsFiles,
  type WorkspaceAgentsSend,
} from "../../../../platform-client/src/workspace-agents.ts";
import {
  AGENT_PACKAGES,
  agentConfigIcon,
  agentConfigPath,
  agentDescription,
  agentFilePath,
  detectPackage,
  PACKAGES_MANIFEST_PATH,
  readPackagesManifest,
  repoAgents,
  type AgentPackage,
  type PackageRow,
  type RepoAgent,
} from "../model/agent-packages.ts";

/**
 * Con qué cuenta se lee: el contexto de la sesión, el id del workspace en el motor y el rol
 * de la persona en ese workspace (del catálogo que ya tiene la superficie; `null` si no lo sabe).
 */
export type PackagesScope = {
  context: string;
  workspace: string;
  send: WorkspaceAgentsSend;
  /** `null`: no se sabe; `undefined`: todavía se está leyendo. */
  role: string | null | undefined;
};

export type PackagesView =
  /**
   * `agents`: todos los agentes del repo `.agents/` del workspace, propios o de un paquete. Su `icon` se
   * lee con `loadAgentIcons` antes de publicar la vista en el controlador (`agent-packages-controller.ts`).
   * `files`: el árbol leído.
   */
  | { kind: "ready"; rows: PackageRow[]; agents: RepoAgent[]; files: readonly string[] }
  /** El borde o el servicio aún no contestan: reintentar sin molestar. */
  | { kind: "not_yet" }
  /** El borde no deja leer el repo con este rol (`code`: lo que contestó). */
  | { kind: "forbidden"; code: string }
  | { kind: "error"; code: string };

/** El ícono que declara el `agent.json` de un agente del repo `.agents/` de la cuenta (`null` si no hay o no se leyó). */
export function accountAgentIcon(view: PackagesView | null | undefined, name: string): string | null {
  return view?.kind === "ready" ? view.agents.find((agent) => agent.name === name)?.icon ?? null : null;
}

/** El paquete que declara un agente en el repo `.agents/` de la cuenta (`null` si no pertenece a uno). */
export function accountAgentPackage(view: PackagesView | null | undefined, name: string): string | null {
  return view?.kind === "ready" ? view.agents.find((agent) => agent.name === name)?.package ?? null : null;
}

/** El árbol `.agents/` del workspace y, si está, su manifiesto; un manifiesto que no se pudo leer es `not_yet`. */
export async function loadAgentPackages(scope: PackagesScope, catalog: readonly AgentPackage[] = AGENT_PACKAGES): Promise<PackagesView> {
  const tree = await workspaceAgentsFiles(scope.send, scope.context, scope.workspace);
  if (tree.kind === "not_yet" || tree.kind === "missing") return { kind: "not_yet" };
  if (tree.kind === "forbidden") return { kind: "forbidden", code: tree.code };
  if (tree.kind === "error") return { kind: "error", code: tree.code };
  const paths = tree.value.files.map((f) => f.path);
  let manifestText: string | null = null;
  if (paths.includes(PACKAGES_MANIFEST_PATH)) {
    const read = await readWorkspaceAgentsFile(scope.send, scope.context, scope.workspace, PACKAGES_MANIFEST_PATH);
    // Listado pero ilegible ahora: no es «sin manifiesto», se vuelve a leer.
    if (read.kind === "forbidden") return { kind: "forbidden", code: read.code };
    if (read.kind !== "ok") return { kind: "not_yet" };
    manifestText = read.value;
  }
  const manifest = readPackagesManifest(manifestText);
  const rows = catalog.map((pkg) => ({ pkg, state: detectPackage(pkg, paths, manifest), paths }));
  return { kind: "ready", rows, agents: repoAgents(paths, rows, manifest), files: paths };
}

/**
 * El ícono de cada agente de una lista ya leída, de su `agent.json` (`extensions.danil.icon`): sin
 * máquina, es lo único que dice qué cara lleva. Solo se lee el de quien lo tiene; uno que no se lee tras
 * los reintentos queda sin ícono (el respaldo).
 */
export async function loadAgentIcons(scope: PackagesScope, view: Extract<PackagesView, { kind: "ready" }>): Promise<Record<string, string | null>> {
  const out: Record<string, string | null> = {};
  await Promise.all(view.agents.map(async (agent) => {
    out[agent.name] = view.files.includes(agentConfigPath(agent.name)) ? agentConfigIcon(await readConfig(scope, agentConfigPath(agent.name))) : null;
  }));
  return out;
}

/** Esperas entre intentos al leer un `agent.json`: un fallo pasajero del borde no deja la cara en el respaldo. */
const CONFIG_RETRY_WAITS = [500, 2000];

/** El texto de un `agent.json`, o `null`. Reintenta lo pasajero; lo que no existe o no se deja leer no se repite. */
async function readConfig(scope: PackagesScope, path: string, waits: readonly number[] = CONFIG_RETRY_WAITS): Promise<string | null> {
  for (let attempt = 0; ; attempt++) {
    const read = await readWorkspaceAgentsFile(scope.send, scope.context, scope.workspace, path).catch(() => null);
    if (read?.kind === "ok") return read.value;
    if (read?.kind === "missing" || read?.kind === "forbidden" || attempt >= waits.length) return null;
    await new Promise((resolve) => setTimeout(resolve, waits[attempt]));
  }
}

/** Las descripciones de los `agent.md` pedidos (solo al abrir el detalle). Una que no se lee queda `null`. */
export async function loadAgentDescriptions(scope: PackagesScope, agents: readonly string[]): Promise<Record<string, string | null>> {
  const out: Record<string, string | null> = {};
  await Promise.all(agents.map(async (agent) => {
    const read = await readWorkspaceAgentsFile(scope.send, scope.context, scope.workspace, agentFilePath(agent)).catch(() => null);
    out[agent] = read?.kind === "ok" ? agentDescription(read.value) : null;
  }));
  return out;
}

export type InstallOutcome =
  | { kind: "installed" }
  | { kind: "template_empty" }
  | { kind: "manifest_broken" }
  | { kind: "not_yet" }
  | { kind: "forbidden"; code: string }
  | { kind: "error"; code: string };

/**
 * Siembra `pkg` con la `Idempotency-Key` del intento (`key`, la misma en cada reintento).
 * La siembra es aditiva (`platform/workspace-agents-v1`): agentes propios no la impiden.
 * `already_populated` dice que el paquete ya consta en `.agents/paquetes.json` (incluida nuestra
 * propia siembra cuya respuesta se perdió) o que ese manifiesto está dañado: se vuelve a leer el
 * árbol y solo es `manifest_broken` (hace falta soporte) si el paquete sigue sin detectarse.
 */
export async function installAgentPackage(scope: PackagesScope, key: string, pkg: AgentPackage = AGENT_PACKAGES[0]): Promise<InstallOutcome> {
  const seed = await seedWorkspaceAgents(scope.send, scope.context, scope.workspace, key, pkg.name);
  if (seed.kind === "not_yet" || seed.kind === "missing") return { kind: "not_yet" };
  if (seed.kind === "forbidden") return { kind: "forbidden", code: seed.code };
  if (seed.kind === "error") return { kind: "error", code: seed.code };
  if (seed.value.status === "seeded") return { kind: "installed" };
  if (seed.value.status === "template_empty") return { kind: "template_empty" };
  if (seed.value.status !== "already_populated") return { kind: "error", code: seed.value.status };
  const view = await loadAgentPackages(scope, [pkg]);
  if (view.kind === "ready") return view.rows[0]?.state.kind === "installed" ? { kind: "installed" } : { kind: "manifest_broken" };
  return view.kind === "not_yet" ? { kind: "not_yet" } : view;
}
