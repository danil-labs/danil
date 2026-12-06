import {
  readWorkspaceAgentsFile,
  seedWorkspaceAgents,
  workspaceAgentsFiles,
  type WorkspaceAgentsFile,
  type WorkspaceAgentsSend,
  type WorkspaceAgentsTree,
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
   * `agents`: todos los agentes del repo `.agents/` del workspace, propios o de un paquete. Su `icon` sale
   * de su `agent.json` (`loadAgentCatalog`).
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

/** Las filas del catálogo y los agentes de un árbol ya leído, con el texto de su manifiesto (`null`: no hay). */
export function packagesView(paths: readonly string[], manifestText: string | null, catalog: readonly AgentPackage[] = AGENT_PACKAGES): ReadyView {
  const manifest = readPackagesManifest(manifestText);
  const rows = catalog.map((pkg) => ({ pkg, state: detectPackage(pkg, paths, manifest), paths }));
  return { kind: "ready", rows, agents: repoAgents(paths, rows, manifest), files: paths };
}

type ReadyView = Extract<PackagesView, { kind: "ready" }>;
type Problem = Exclude<PackagesView, ReadyView>;

/** El árbol `.agents/` del workspace y, si está, su manifiesto; un manifiesto que no se pudo leer es `not_yet`. */
export async function loadAgentPackages(scope: PackagesScope, catalog: readonly AgentPackage[] = AGENT_PACKAGES): Promise<PackagesView> {
  const tree = await readTree(scope);
  if (!("commit" in tree)) return tree;
  const manifest = await readManifest(scope, tree.files, null);
  return typeof manifest === "object" && manifest !== null ? manifest : packagesView(tree.files.map((f) => f.path), manifest, catalog);
}

async function readTree(scope: PackagesScope): Promise<WorkspaceAgentsTree | Problem> {
  const tree = await workspaceAgentsFiles(scope.send, scope.context, scope.workspace);
  if (tree.kind === "not_yet" || tree.kind === "missing") return { kind: "not_yet" };
  if (tree.kind === "forbidden") return { kind: "forbidden", code: tree.code };
  if (tree.kind === "error") return { kind: "error", code: tree.code };
  return tree.value;
}

/** El texto del manifiesto (`null` si no está listado), el ya leído si su `oid` no cambió, o el problema. */
async function readManifest(scope: PackagesScope, files: readonly WorkspaceAgentsFile[], known: CatalogSnapshot["manifest"]): Promise<string | null | Problem> {
  const listed = files.find((f) => f.path === PACKAGES_MANIFEST_PATH);
  if (!listed) return null;
  if (known && known.oid === listed.oid) return known.text;
  const read = await readWorkspaceAgentsFile(scope.send, scope.context, scope.workspace, PACKAGES_MANIFEST_PATH);
  // Listado pero ilegible ahora: no es «sin manifiesto», se vuelve a leer.
  if (read.kind === "forbidden") return { kind: "forbidden", code: read.code };
  if (read.kind !== "ok") return { kind: "not_yet" };
  return read.value;
}

/**
 * Lo que queda de una lectura buena, por (contexto, workspace): el `commit` y el árbol, el manifiesto y el
 * ícono del `agent.json` de cada agente con el `oid` del que salió. Con él la ventana pinta al volver sin
 * pedir nada (`agent-packages-cache.ts`) y, al releer, solo pide los archivos cuyo `oid` cambió.
 */
export type CatalogSnapshot = {
  commit: string | null;
  files: WorkspaceAgentsFile[];
  manifest: { oid: string; text: string } | null;
  /** Solo los `agent.json` que se leyeron (o que no existen): uno que no contestó se vuelve a pedir. */
  icons: Record<string, { oid: string; icon: string | null }>;
};

/** La vista que dejó una lectura buena, con sus íconos. */
export function snapshotView(snapshot: CatalogSnapshot, catalog: readonly AgentPackage[] = AGENT_PACKAGES): ReadyView {
  return withIcons(packagesView(snapshot.files.map((f) => f.path), snapshot.manifest?.text ?? null, catalog), (name) => snapshot.icons[name]?.icon ?? null);
}

const withIcons = (view: ReadyView, icon: (name: string) => string | null): ReadyView =>
  ({ ...view, agents: view.agents.map((agent) => ({ ...agent, icon: icon(agent.name) })) });

/** El `agent.json` de cada agente listado que lo tiene, con su `oid`. */
const agentConfigs = (view: ReadyView, files: readonly WorkspaceAgentsFile[]) =>
  view.agents.flatMap((agent) => {
    const file = files.find((f) => f.path === agentConfigPath(agent.name));
    return file ? [{ name: agent.name, oid: file.oid }] : [];
  });

/**
 * El catálogo de la cuenta en una sola pasada: el árbol y, en paralelo, el manifiesto y el `agent.json` de
 * cada agente (su `extensions.danil.icon`: sin máquina, es lo único que dice qué cara lleva). Con `known`
 * (la última lectura buena), el mismo `commit` no pide nada más y uno nuevo solo pide los archivos cuyo `oid`
 * cambió. Un `agent.json` que falla de paso se reintenta (`CONFIG_RETRY_WAITS`) sin retener la lista:
 * `early` la recibe con el ícono que ya se sabía y la llamada termina con el leído.
 */
export async function loadAgentCatalog(
  scope: PackagesScope,
  known: CatalogSnapshot | null,
  early?: (view: ReadyView) => void,
): Promise<{ view: PackagesView; snapshot: CatalogSnapshot | null; unchanged: boolean }> {
  const tree = await readTree(scope);
  if (!("commit" in tree)) return { view: tree, snapshot: null, unchanged: false };
  const paths = tree.files.map((f) => f.path);
  // Las caras no dependen del manifiesto: la lista de agentes sale de los `agent.md` del árbol.
  const listed = packagesView(paths, null);
  const configs = agentConfigs(listed, tree.files);
  const same = known !== null && tree.commit !== null && tree.commit === known.commit
    && configs.every((c) => known.icons[c.name]?.oid === c.oid);
  if (same) return { view: snapshotView(known), snapshot: known, unchanged: true };
  const icons: CatalogSnapshot["icons"] = {};
  const pending: Promise<void>[] = [];
  const first = configs.map(async ({ name, oid }) => {
    const cached = known?.icons[name];
    if (cached?.oid === oid) { icons[name] = cached; return; }
    const path = agentConfigPath(name);
    const once = await readConfigOnce(scope, path);
    if (once !== "retry") { icons[name] = { oid, icon: agentConfigIcon(once) }; return; }
    pending.push(readConfig(scope, path).then((text) => { if (text !== null) icons[name] = { oid, icon: agentConfigIcon(text) }; }));
  });
  const [manifest] = await Promise.all([readManifest(scope, tree.files, known?.manifest ?? null), ...first]);
  if (typeof manifest === "object" && manifest !== null) return { view: manifest, snapshot: null, unchanged: false };
  const base = packagesView(paths, manifest);
  const manifestFile = tree.files.find((f) => f.path === PACKAGES_MANIFEST_PATH);
  const snapshot = (): CatalogSnapshot => ({ commit: tree.commit, files: tree.files, manifest: manifestFile && manifest !== null ? { oid: manifestFile.oid, text: manifest } : null, icons: { ...icons } });
  if (pending.length) {
    // Mientras se reintenta, la cara que ya se sabía de ese agente (o el respaldo).
    early?.(withIcons(base, (name) => icons[name]?.icon ?? known?.icons[name]?.icon ?? null));
    await Promise.all(pending);
  }
  return { view: withIcons(base, (name) => icons[name]?.icon ?? null), snapshot: snapshot(), unchanged: false };
}

/** Esperas entre intentos al leer un `agent.json`: un fallo pasajero del borde no deja la cara en el respaldo. */
const CONFIG_RETRY_WAITS = [500, 2000];

/** Un intento: el texto, `null` si no existe o no se deja leer, o `retry` si falló de paso. */
async function readConfigOnce(scope: PackagesScope, path: string): Promise<string | null | "retry"> {
  const read = await readWorkspaceAgentsFile(scope.send, scope.context, scope.workspace, path).catch(() => null);
  if (read?.kind === "ok") return read.value;
  return read?.kind === "missing" || read?.kind === "forbidden" ? null : "retry";
}

/** El texto de un `agent.json` tras los reintentos de `CONFIG_RETRY_WAITS`, o `null`. */
async function readConfig(scope: PackagesScope, path: string): Promise<string | null> {
  for (const wait of CONFIG_RETRY_WAITS) {
    await new Promise((resolve) => setTimeout(resolve, wait));
    const once = await readConfigOnce(scope, path);
    if (once !== "retry") return once;
  }
  return null;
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
