/**
 * Paquetes de agentes del workspace (Configuración › Agentes y skills › Agentes).
 *
 * Todavía no hay una ruta de catálogo de paquetes (IA y agentes, 2026-11-29). Lo que trae
 * un paquete **sin instalar** se copia de su plantilla: `danil-labs/danil-agents`
 * `business/paquete.json` v0.3.0 (d9fc1e4), con los nombres visibles de cada
 * `appearance.json` y las skills de cada carpeta. **Instalado** se lee del repo `.agents/`
 * del workspace (`platform/workspace-agents-v1`): el manifiesto `.agents/paquetes.json`
 * que publica `scripts/publish-template.mjs` y los archivos que de verdad están.
 */

export type AgentPackageAgent = { name: string; label: string; skills: readonly string[] };

export type AgentPackage = {
  name: string;
  title: string;
  description: string;
  /** La versión publicada de la plantilla de la que salió este resumen. */
  version: string;
  agents: readonly AgentPackageAgent[];
  /** Skills compartidas por todos los agentes del paquete. */
  skills: readonly string[];
};

export const BUSINESS_AGENT_PACKAGE: AgentPackage = {
  name: "business",
  title: "Danil Business",
  description:
    "Cinco agentes para ventas, dirección, diseño, finanzas y RH, con herramientas para producir documentos y contenido.",
  version: "0.3.0",
  agents: [
    { name: "ventas", label: "Ventas", skills: ["ventas", "atencion", "canales-mensajeria"] },
    { name: "direccion", label: "Dirección", skills: ["planeacion", "operaciones"] },
    { name: "diseno", label: "Diseño", skills: ["marca", "marketing", "imagenes", "video", "sitios-web"] },
    { name: "finanzas", label: "Finanzas", skills: ["analisis-financiero", "modelo-financiero"] },
    { name: "rh", label: "RH", skills: ["reclutamiento", "guiones", "documentacion-personal"] },
  ],
  skills: ["contexto-negocio", "documentos-pdf", "documentos-office"],
};

export const AGENT_PACKAGES: readonly AgentPackage[] = [BUSINESS_AGENT_PACKAGE];

export const PACKAGES_MANIFEST_PATH = ".agents/paquetes.json";
export const agentFilePath = (agent: string) => `.agents/agents/${agent}/agent.md`;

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
    const names = declared.agents.length ? declared.agents : pkg.agents.map((a) => a.name);
    return { kind: "installed", version: declared.version, agents: names.filter(has) };
  }
  const names = pkg.agents.map((a) => a.name);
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

/** El nombre visible de un agente del paquete; uno que no conoce la plantilla va con su nombre. */
export function agentLabel(pkg: AgentPackage, name: string): string {
  return pkg.agents.find((a) => a.name === name)?.label ?? name;
}

/**
 * Quién puede instalar: solo `owner` o `admin` del workspace (la ruta `seed` contesta
 * `403 admin_required` a los demás); sin rol conocido, nadie. Sin imports: lo usa también el teléfono.
 */
export function installGate(role: string | null | undefined): { allowed: true } | { allowed: false; reason: "admin_required" | "role_unknown" } {
  const value = role?.trim().toLowerCase();
  if (!value) return { allowed: false, reason: "role_unknown" };
  return value === "owner" || value === "admin" ? { allowed: true } : { allowed: false, reason: "admin_required" };
}
