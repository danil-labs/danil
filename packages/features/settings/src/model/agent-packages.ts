/**
 * Paquetes de agentes del workspace (Configuración › Agentes y skills › Agentes).
 *
 * Todavía no hay una ruta de catálogo de paquetes (IA y agentes, 2026-11-29). Lo que trae
 * un paquete **sin instalar** se copia de su plantilla: `danil-labs/danil-agents`
 * `business/paquete.json` v0.3.0 (d9fc1e4), con sus agentes y sus skills compartidas (los nombres
 * visibles, de cada `appearance.json`, viven en los locales); las de cada agente se leen del repo
 * al instalarlo. **Instalado** se lee del repo `.agents/`
 * del workspace (`platform/workspace-agents-v1`): el manifiesto `.agents/paquetes.json`
 * que publica `scripts/publish-template.mjs` y los archivos que de verdad están.
 */

export type AgentPackage = {
  name: string;
  /** Los agentes de la plantilla, en su orden. Su nombre visible está en los locales. */
  agents: readonly string[];
  /** Skills compartidas por todos los agentes del paquete. */
  skills: readonly string[];
};

/**
 * Business. Lo instala cualquier owner o admin del workspace, en cualquier plan; la edición
 * Business solo lo trae instalado de entrada (Alejandro, 2026-11-29).
 */
export const BUSINESS_AGENT_PACKAGE: AgentPackage = {
  name: "business",
  agents: ["ventas", "direccion", "diseno", "finanzas", "rh"],
  skills: ["contexto-negocio", "documentos-pdf", "documentos-office"],
};

export const AGENT_PACKAGES: readonly AgentPackage[] = [BUSINESS_AGENT_PACKAGE];

/**
 * Las claves de los textos del catálogo, sin el prefijo de cada superficie (la ventana antepone
 * `settings.`): `agent_packages.catalog.<paquete>.title|description|agents.<agente>`.
 */
export const packageTextKey = (pkg: AgentPackage, field: "title" | "description") => `agent_packages.catalog.${pkg.name}.${field}`;

/** La clave del nombre visible de un agente de la plantilla; `null` si la plantilla no lo trae (va con su nombre). */
export const agentLabelKey = (pkg: AgentPackage, name: string) =>
  pkg.agents.includes(name) ? `agent_packages.catalog.${pkg.name}.agents.${name}` : null;

/** La clave del nombre visible de un agente perteneciente a un paquete conocido; `null` si no aplica. */
export const packageAgentLabelKey = (pkgName: string | null | undefined, name: string): string | null => {
  const pkg = AGENT_PACKAGES.find((p) => p.name === pkgName);
  return pkg ? agentLabelKey(pkg, name) : null;
};

export const PACKAGES_MANIFEST_PATH = ".agents/paquetes.json";
export const agentFilePath = (agent: string) => `.agents/agents/${agent}/agent.md`;
/** La configuración del agente (`create-agent` SPEC § 7.12): su ícono va en `extensions.danil.icon`. */
export const agentConfigPath = (agent: string) => `.agents/agents/${agent}/agent.json`;

/** El `extensions.danil.icon` de un `agent.json`, tal cual (la librería lo resuelve al pintar); uno ilegible no trae ícono. */
export function agentConfigIcon(text: string | null | undefined): string | null {
  try {
    const icon = (JSON.parse(text ?? "") as { extensions?: { danil?: { icon?: unknown } } } | null)?.extensions?.danil?.icon;
    return typeof icon === "string" && icon.trim() ? icon.trim() : null;
  } catch {
    return null;
  }
}

export type InstalledEntry = { version: string | null; agents: string[] };

/** `.agents/paquetes.json` → `{ paquetes: { <nombre>: { version, commit, agentes } } }`. Uno ilegible no cuenta. */
export function readPackagesManifest(text: string | null | undefined): Record<string, InstalledEntry> {
  if (!text) return {};
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return {};
  }
  const paquetes = (raw as { paquetes?: unknown } | null)?.paquetes;
  if (!paquetes || typeof paquetes !== "object" || Array.isArray(paquetes)) return {};
  const out: Record<string, InstalledEntry> = {};
  for (const [name, value] of Object.entries(paquetes as Record<string, unknown>)) {
    if (!value || typeof value !== "object") continue;
    const entry = value as { version?: unknown; agentes?: unknown };
    const agents = Array.isArray(entry.agentes) ? entry.agentes.filter((a): a is string => typeof a === "string") : [];
    out[name] = { version: typeof entry.version === "string" && entry.version ? entry.version : null, agents };
  }
  return out;
}

export type PackageState =
  | { kind: "installed"; version: string | null; agents: string[] }
  | { kind: "not_installed" };

/**
 * Instalado si el manifiesto lo declara, o si están todos sus agentes (un repo sembrado
 * antes de que existiera el manifiesto). Los agentes son los que de verdad están en el repo.
 */
export function detectPackage(
  pkg: AgentPackage,
  paths: readonly string[],
  manifest: Record<string, InstalledEntry>,
): PackageState {
  const present = new Set(paths);
  const has = (agent: string) => present.has(agentFilePath(agent));
  const declared = manifest[pkg.name];
  if (declared) {
    const names = declared.agents.length ? declared.agents : [...pkg.agents];
    return { kind: "installed", version: declared.version, agents: names.filter(has) };
  }
  const names = [...pkg.agents];
  if (names.length && names.every(has)) return { kind: "installed", version: null, agents: names };
  return { kind: "not_installed" };
}

/** Las skills que el repo trae para un agente (`.agents/agents/<a>/skills/<s>/SKILL.md`) y las compartidas. */
export function installedSkills(paths: readonly string[], agent?: string): string[] {
  const prefix = agent ? `.agents/agents/${agent}/skills/` : ".agents/skills/";
  const out = new Set<string>();
  for (const path of paths) {
    if (!path.startsWith(prefix) || !path.endsWith("/SKILL.md")) continue;
    const name = path.slice(prefix.length, -"/SKILL.md".length);
    if (name && !name.includes("/")) out.add(name);
  }
  return [...out].sort();
}

/** La descripción del encabezado YAML de un `agent.md` (`description: …`, con o sin comillas). */
export function agentDescription(markdown: string | null | undefined): string | null {
  if (!markdown?.startsWith("---")) return null;
  const end = markdown.indexOf("\n---", 3);
  if (end < 0) return null;
  for (const line of markdown.slice(3, end).split("\n")) {
    const match = /^description:\s*(.*)$/.exec(line.trim());
    if (!match) continue;
    const value = match[1].trim().replace(/^(["'])(.*)\1$/, "$2").trim();
    return value || null;
  }
  return null;
}

/**
 * Quién puede instalar: solo `owner` o `admin` del workspace (la ruta `seed` contesta
 * `403 admin_required` a los demás); sin rol conocido, nadie. Sin imports: lo usa también el teléfono.
 */
export function installGate(role: string | null | undefined): { allowed: true } | { allowed: false; reason: "admin_required" | "role_unknown" | "role_pending" } {
  // `undefined`: el rol todavía se está leyendo (el botón espera sin motivo).
  if (role === undefined) return { allowed: false, reason: "role_pending" };
  const value = role?.trim().toLowerCase();
  if (!value) return { allowed: false, reason: "role_unknown" };
  return value === "owner" || value === "admin" ? { allowed: true } : { allowed: false, reason: "admin_required" };
}

/** Una fila del catálogo con lo que se detectó en el repo. */
export type PackageRow = { pkg: AgentPackage; state: PackageState; paths: readonly string[] };

/** Los agentes del paquete: los que están en el repo si está instalado; si no, los de su plantilla. */
export const agentsOf = (row: PackageRow): readonly string[] =>
  row.state.kind === "installed" && row.state.agents.length ? row.state.agents : row.pkg.agents;

/** La versión instalada (la del manifiesto); `null` sin instalar o sin manifiesto. */
export const versionOf = (row: PackageRow): string | null => (row.state.kind === "installed" ? row.state.version : null);

/** Las skills compartidas: las del repo si está instalado; si no, las de la plantilla. */
export const sharedSkills = (row: PackageRow): string[] =>
  row.state.kind === "installed" ? installedSkills(row.paths) : [...row.pkg.skills];

/** Los agentes de todos los paquetes instalados. */
export const installedAgents = (rows: readonly PackageRow[]): string[] =>
  rows.flatMap((row) => (row.state.kind === "installed" ? row.state.agents : []));

/** Un agente que la máquina ya lista y que vino de un paquete (`agent.package`). */
/** `icon`: el que el motor devuelve para el agente; el detalle del paquete lo pinta como cualquier otra superficie. */
export type MachinePackageAgent = { name: string; package: string; icon?: string | null };

/** Si hay tarjeta para ese paquete; uno desconocido deja sus agentes en «Agentes propios». */
export const isKnownPackage = (name: string | null | undefined): name is string =>
  !!name && AGENT_PACKAGES.some((pkg) => pkg.name === name);

/**
 * Los agentes que muestra la tarjeta de un paquete: los del repo o la plantilla y, además, los que
 * la máquina lista con ese paquete, esté como esté el borde o el repo (ninguno se queda sin fila).
 */
export function packageAgentNames(row: PackageRow, machine: readonly MachinePackageAgent[]): string[] {
  const names = [...agentsOf(row)];
  for (const agent of machine) if (agent.package === row.pkg.name && !names.includes(agent.name)) names.push(agent.name);
  return names;
}

/** La fila de un paquete antes de leer el repo (o si no se puede): lo de su plantilla. */
export const templateRow = (pkg: AgentPackage): PackageRow => ({ pkg, state: { kind: "not_installed" }, paths: [] });

/**
 * Un agente del repo `.agents/` del workspace en la cuenta, el paquete que lo trajo (`null`: propio) y
 * el ícono que declara su `agent.json` (`extensions.danil.icon`; `null` si no declara o no se leyó).
 */
export type RepoAgent = { name: string; package: string | null; icon?: string | null };

/**
 * Todos los agentes del repo `.agents/` (`.agents/agents/<nombre>/agent.md`), con el paquete que
 * los declara en el manifiesto o que se detectó instalado. Son agentes del workspace como cualquier
 * otro: el paquete solo los instaló.
 */
export function repoAgents(paths: readonly string[], rows: readonly PackageRow[], manifest: Record<string, InstalledEntry>): RepoAgent[] {
  const out: RepoAgent[] = [];
  for (const path of paths) {
    const match = /^\.agents\/agents\/([^/]+)\/agent\.md$/.exec(path);
    if (!match) continue;
    const name = match[1];
    const fromRow = rows.find((row) => row.state.kind === "installed" && row.state.agents.includes(name))?.pkg.name;
    const fromManifest = Object.entries(manifest).find(([, entry]) => entry.agents.includes(name))?.[0];
    out.push({ name, package: fromRow ?? fromManifest ?? null });
  }
  return out;
}


/**
 * Los tres niveles de agentes (Alejandro, 2026-11-30), todos del mismo tipo y listados juntos:
 * `repo` (`.agents/` del repositorio o carpeta), `project` (instalados para el proyecto vía Artifacts)
 * y `workspace` (instalados para todo el workspace vía Artifacts, p. ej. Danil Business).
 */
export type AgentOrigin = "repo" | "project" | "workspace";
const ORIGINS: readonly AgentOrigin[] = ["repo", "project", "workspace"];
const isOrigin = (value: unknown): value is AgentOrigin => ORIGINS.includes(value as AgentOrigin);

/**
 * El nivel de un agente que lista la máquina. Manda `level` del motor (contrato propuesto, aún no
 * existe; `origin` ya es la ruta de la declaración y no se reinterpreta). Sin él, su `own_scope`:
 * `workspace` o `project`, y `null` explícito es del repositorio. Un alcance que no se entiende es
 * `null`: no se etiqueta y no gana la precedencia.
 */
export function agentOrigin(agent: { level?: unknown; own?: unknown; own_scope?: { kind?: unknown } | null }): AgentOrigin | null {
  if (isOrigin(agent.level)) return agent.level;
  // El motor serializa `own_scope: null` para los del repositorio (`HandlerDefinition`); si lo omitiera,
  // `own: false` dice lo mismo: vive en el material del cliente, no en app data.
  if (agent.own_scope === null || (agent.own_scope === undefined && agent.own === false)) return "repo";
  const kind = agent.own_scope?.kind;
  return kind === "workspace" || kind === "project" ? kind : null;
}

/**
 * La carpeta de una entrada (la única regla, para todas las superficies): ninguna si es del workspace (es de
 * todas); la de su `own_scope.id` si es de un proyecto; si no, la carpeta en que se listó (`listedIn`).
 */
export function agentProject(agent: { level?: unknown; own?: unknown; own_scope?: { kind?: unknown; id?: unknown } | null }, listedIn: string | null): string | null {
  if (agentOrigin(agent) === "workspace") return null;
  const id = agent.own_scope?.kind === "project" ? agent.own_scope.id : null;
  return typeof id === "string" && id ? id : listedIn || null;
}

/** El nivel que gana el nombre según el motor (`shadowed_by`); `null` si no lo dice. */
export const agentShadowedBy = (agent: { shadowed_by?: unknown }): AgentOrigin | null =>
  isOrigin(agent.shadowed_by) ? agent.shadowed_by : null;

/**
 * La identidad de una entrada de la lista: el mismo nombre en dos niveles son dos entradas, y uno de
 * repo o de proyecto de dos carpetas también (`project`); uno del workspace es el mismo en todas.
 */
export const agentEntryKey = (origin: AgentOrigin | null, name: string, project: string | null) =>
  `${origin ?? "?"}\u0000${origin === "workspace" ? "" : project ?? ""}\u0000${name}`;

/**
 * Una entrada de la lista en un nivel; `shadowedBy` es el del motor si lo dijo. `project` es la carpeta
 * cuyo repo o instalación de proyecto la declara; para el nivel `workspace` no cuenta (es de todas).
 */
export type LeveledAgent<T> = { name: string; origin: AgentOrigin | null; shadowedBy: AgentOrigin | null; package: string | null; project: string | null; item: T };

/**
 * El contexto de una tarea (Alejandro, 2026-11-30): el workspace siempre y, si la tarea tiene uno, el
 * proyecto (la carpeta). Sin proyecto solo cuentan los agentes del workspace; con proyecto, los de ese
 * proyecto (repo e instalación de proyecto) más los del workspace. No hay agentes globales.
 */
export type AgentContext = { project?: string | null; includeAllProjects?: boolean };

/** Un nivel desconocido (`null`) va al final: nunca gana a uno conocido. */
const rank = (origin: AgentOrigin | null) => (origin ? { repo: 0, project: 1, workspace: 2 }[origin] : 3);
const best = <T>(entries: readonly LeveledAgent<T>[], preferredProject: string | null = null) =>
  entries.reduce((a, b) => {
    const rankDiff = rank(b.origin) - rank(a.origin);
    if (rankDiff !== 0) return rankDiff < 0 ? b : a;
    if (preferredProject) {
      if (b.project === preferredProject && a.project !== preferredProject) return b;
      if (a.project === preferredProject && b.project !== preferredProject) return a;
    }
    return a;
  });

/**
 * Si la entrada está en el contexto: las del workspace en todos; las de repo o proyecto solo en el
 * suyo. Una de nivel desconocido es de la carpeta en que se listó (sin carpeta, del workspace).
 */
const visibleIn = (entry: LeveledAgent<unknown>, project: string | null) => {
  if (entry.origin === "workspace") return true;
  if (entry.origin === null && !entry.project) return true;
  return !!project && entry.project === project;
};

/**
 * La precedencia dentro de un contexto (`docs/decisions/2026-11-30-agent-levels-precedence.md`): gana
 * el más específico, repo > proyecto > workspace. El `shadowed_by` del motor manda solo si el que tapa
 * está en este mismo contexto: uno de repo de la carpeta A nunca tapa a nadie en la carpeta B.
 */
function resolveLevels<T>(entries: readonly LeveledAgent<T>[], preferredProject: string | null = null) {
  const byName = new Map<string, LeveledAgent<T>[]>();
  for (const entry of entries) {
    const group = byName.get(entry.name);
    if (group) group.push(entry);
    else byName.set(entry.name, [entry]);
  }
  const shown: { winner: LeveledAgent<T>; losers: LeveledAgent<T>[] }[] = [];
  for (const group of byName.values()) {
    const open = group.filter((entry) => !entry.shadowedBy || !group.some((other) => other !== entry && other.origin === entry.shadowedBy));
    const winner = best(open.length ? open : group, preferredProject);
    const losers = group.filter((entry) => entry !== winner);
    shown.push({ winner, losers });
  }
  return shown;
}

/**
 * El ícono de un agente, una sola regla para el riel, la vista del agente y Configuración: el que
 * devuelve el motor (`icon`, de su `agent.json`) y, si el motor no lo trae (sin máquina, o un motor que
 * aún no lo manda), el que declara el mismo `agent.json` en el repo `.agents/` de la cuenta. Ese repo es
 * del workspace: no cuenta para un agente de repo o de proyecto con el mismo nombre.
 */
export function declaredIcon(engine: string | null | undefined, account: string | null | undefined, origin: AgentOrigin | null): string | null {
  return engine || (origin === "repo" || origin === "project" ? null : account || null);
}

/** Un agente tal como lo pintan las listas: lo que dio la máquina (`item`) o, si solo está en la cuenta, `null`. */
export type MergedAgent<T> = {
  name: string;
  origin: AgentOrigin | null;
  package: string | null;
  /** La carpeta que lo declara si es de repo o de proyecto; `null` si es del workspace. */
  project: string | null;
  item: T | null;
  /** Solo está en el repo `.agents/` de la cuenta: la máquina aún no lo sincronizó. */
  pendingSync: boolean;
  /** Los niveles que tapa en este contexto (para su detalle). */
  alsoIn: readonly { origin: AgentOrigin | null; package: string | null }[];
};

/**
 * La única resolución de agentes, la que usan Configuración, el riel y `/m`: recibe el contexto de la
 * tarea y devuelve los agentes visibles en él, uno por nombre con su nivel, y en `alsoIn` los que tapa.
 * Entran lo que lista la máquina (de cualquier carpeta) y los agentes del repo `.agents/` de la cuenta,
 * que son del workspace (el paquete Business es de workspace y nunca de un proyecto), con el paquete
 * completado desde ese repo. Un paquete solo marca entradas del workspace.
 */
export function resolveAgentsInContext<T>(listed: readonly LeveledAgent<T>[], account: readonly RepoAgent[], context: AgentContext): MergedAgent<T>[] {
  const project = context.project || null;
  const includeAll = context.includeAllProjects === true;
  const fromAccount = new Map(account.map((agent) => [agent.name, agent.package] as const));
  const machine = listed
    .map((entry): LeveledAgent<T> => entry.origin === "workspace"
      ? { ...entry, project: null, package: entry.package ?? fromAccount.get(entry.name) ?? null }
      : { ...entry, package: entry.origin === null ? entry.package : null })
    .filter((entry) => includeAll || visibleIn(entry, project));
  const keys = new Set(machine.map((entry) => agentEntryKey(entry.origin, entry.name, entry.project)));
  // Uno que la máquina ya lista en el workspace (o en un nivel desconocido) no se añade: ya lo tiene.
  const pending = account
    .filter((agent) => !keys.has(agentEntryKey("workspace", agent.name, null)) && !machine.some((entry) => entry.origin === null && entry.name === agent.name))
    .map((agent): LeveledAgent<T | null> => ({ name: agent.name, origin: "workspace", shadowedBy: null, package: agent.package, project: null, item: null }));
  return resolveLevels<T | null>([...machine, ...pending], project).map(({ winner, losers }) => ({
    name: winner.name,
    origin: winner.origin,
    package: winner.package,
    project: winner.origin === "workspace" ? null : winner.project,
    item: winner.item,
    pendingSync: winner.item === null,
    alsoIn: losers.map((other) => ({ origin: other.origin, package: other.package })),
  }));
}

/**
 * Las entradas que ganan en el contexto de una carpeta (`""` o `null`: sin carpeta), por su `agentEntryKey`. Lo
 * que la máquina dice de esa carpeta por nombre (estado, tareas en vivo) y lanzar ahí son de la que gana: en A,
 * el `ventas` de su repo; el del workspace no se suma ni se lanza en A.
 */
export function winnersIn<T>(entries: readonly LeveledAgent<T>[], project: string | null): Set<string> {
  return new Set(resolveAgentsInContext(entries, [], { project }).map((entry) => agentEntryKey(entry.origin, entry.name, entry.project)));
}

/** La clave de la marca de un paquete conocido («Danil Business»); `null` si no hay tarjeta para él. */
export const packageMarkKey = (name: string | null | undefined): string | null => {
  const pkg = AGENT_PACKAGES.find((p) => p.name === name);
  return pkg ? packageTextKey(pkg, "title") : null;
};

/**
 * «También definido en Workspace (Danil Business), tapado por Repo», con las palabras de cada superficie:
 * `origin` traduce un nivel, `mark` la marca de un paquete y `line` arma la frase.
 */
export function describeAlsoIn(
  agent: Pick<MergedAgent<unknown>, "origin" | "alsoIn">,
  words: { origin: (origin: AgentOrigin) => string; mark: (pkg: string | null) => string | null; line: (levels: string, winner: string) => string },
): string | null {
  const known = agent.alsoIn.filter((other) => other.origin);
  if (!agent.origin || !known.length) return null;
  const levels = known.map((other) => {
    const mark = words.mark(other.package);
    return mark ? `${words.origin(other.origin!)} (${mark})` : words.origin(other.origin!);
  }).join(", ");
  return words.line(levels, words.origin(agent.origin));
}
