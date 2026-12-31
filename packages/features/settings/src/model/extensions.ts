/**
 * Modelo puro de Configuración › Plugins: partición del catálogo,
 * localización ES/EN, reglas de plan mínimo y validación del manifiesto privado.
 */
import type {
  ConnectorSecretAuthConfig,
  ExtensionCatalogItem,
  ExtensionLocalizedText,
  ExtensionProposal,
} from "../../../../platform-client/src/extensions.ts";
import {
  connectionPrerequisiteOf,
  type ExtensionConnectionPrerequisite,
  type ExtensionConnectionStatus,
} from "../../../../platform-client/src/extension-connections.ts";
import type { PluginMarkSource } from "../../../../ui/src/pluginMark.ts";

export type PlatformScopeResolver = (
  workspace: string | null,
  context: string | null,
) => { contextId: string | null; orgId: string | null; workspaceId: string | null };

export type ExtensionFace = "mcp" | "channel" | "ui" | "connections";

export type ExtensionLimitationReason = "provider" | "decision";

/** Una limitación declarada por el manifiesto (`limitations[]`): qué no hace el plugin y por qué. */
export type ExtensionLimitation = {
  id: string;
  reason: ExtensionLimitationReason;
  summary: ExtensionLocalizedText;
  why: ExtensionLocalizedText;
  doc_url: string | null;
};

const MAX_EXTENSION_LIMITATIONS = 16;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function localizedTextOf(raw: unknown): ExtensionLocalizedText | null {
  if (!isRecord(raw)) return null;
  const es = typeof raw.es === "string" ? raw.es.trim() : "";
  if (!es) return null;
  const en = typeof raw.en === "string" ? raw.en.trim() : "";
  return en ? { es, en } : { es };
}

function safeHttpsDocUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || /[\s\p{Cc}]/u.test(trimmed) || trimmed.includes("?") || trimmed.includes("#")) return null;
  if (!URL.canParse(trimmed)) return null;
  const parsed = new URL(trimmed);
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port) return null;
  return trimmed;
}

/**
 * Extrae y valida defensivamente `manifest.limitations[]` para mostrarlo en la ficha del plugin.
 * Entradas mal formadas se omiten y una `doc_url` inválida se descarta sin romper la ficha.
 */
export function extensionLimitations(item: ExtensionCatalogItem): ExtensionLimitation[] {
  const raw = item.manifest?.limitations;
  if (!Array.isArray(raw)) return [];
  const out: ExtensionLimitation[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (out.length >= MAX_EXTENSION_LIMITATIONS) break;
    if (!isRecord(entry)) continue;
    const id = typeof entry.id === "string" ? entry.id.trim() : "";
    if (!id || seen.has(id)) continue;
    if (entry.reason !== "provider" && entry.reason !== "decision") continue;
    const summary = localizedTextOf(entry.summary);
    const why = localizedTextOf(entry.why);
    if (!summary || !why) continue;
    seen.add(id);
    out.push({
      id,
      reason: entry.reason,
      summary,
      why,
      doc_url: safeHttpsDocUrl(entry.doc_url),
    });
  }
  return out;
}

export type ExtensionActionErrorKind =
  | "plan_upgrade_required"
  | "organization_admin_required"
  | "extension_not_removable"
  | "extension_manifest_invalid"
  | "carrier_not_allowed"
  | "unavailable"
  | "unknown";

export type PrivateManifestParseResult =
  | { ok: true; manifest: Record<string, unknown>; id: string; version: string }
  | { ok: false; error: "empty" | "invalid_json" | "not_object" | "missing_fields" | "unsupported_runtime" };

const INSTALLED_ATTENTION_STATUSES = new Set([
  "needs_review",
  "needs_reconnect",
  "paused",
  "pending_consent",
]);
const PRIVATE_RUNTIMES = new Set(["remote_mcp", "http_template"]);

export function extensionRequiresSecretConnection(item: ExtensionCatalogItem): boolean {
  if (!item.has_connections_face) return false;
  const auth = item.manifest?.auth ?? [];
  return auth.some((entry) => entry.kind === "secret");
}

/** Una conexión de cuenta OAuth que declara el manifiesto (`connections[].kind = "oauth_account"`) con los scopes de su `auth[]`. */
export type ExtensionOAuthConnection = {
  id: string;
  title: ExtensionLocalizedText | null;
  providers: string[];
  scopes: string[];
  permissions: { scopes: string[]; label: ExtensionLocalizedText }[];
  prerequisite: ExtensionConnectionPrerequisite | null;
};

/** Los `auth[].kind` con que se conecta una cuenta en la página del proveedor. */
const ACCOUNT_AUTH = new Set(["oauth2", "mcp_oauth"]);
const texts = (list: unknown): string[] =>
  Array.isArray(list) ? list.filter((s): s is string => typeof s === "string" && s.trim().length > 0) : [];

/** Las conexiones `oauth_account` del manifiesto, con los scopes y los textos de permisos de su `auth[]`. */
export function extensionOAuthConnections(item: ExtensionCatalogItem): ExtensionOAuthConnection[] {
  const auth = item.manifest?.auth ?? [];
  const out: ExtensionOAuthConnection[] = [];
  for (const conn of item.manifest?.connections ?? []) {
    if (conn.kind !== "oauth_account" || typeof conn.id !== "string") continue;
    const method = auth.find((entry) => entry.id === conn.auth && ACCOUNT_AUTH.has(entry.kind));
    out.push({
      id: conn.id,
      title: conn.title ?? null,
      providers: texts(conn.providers),
      scopes: texts(method?.scopes),
      permissions: (Array.isArray(method?.permissions) ? method.permissions : []).flatMap((group) => (group?.label ? [{ scopes: texts(group.scopes), label: group.label }] : [])),
      prerequisite: connectionPrerequisiteOf(conn.prerequisite),
    });
  }
  return out;
}

/** Lo mínimo del estado de una conexión que deciden estas reglas (de `GET /v1/extensions/{id}/connections`). */
type ConnectionLike = { id?: string; status: ExtensionConnectionStatus };

export type ExtensionConnectMode = "oauth" | "secret" | null;

/**
 * Cómo se conecta la cuenta del plugin. OAuth si el manifiesto declara una conexión `oauth_account`,
 * salvo que el servidor diga que la principal no se ofrece (`not_offered`) y el plugin tenga token: entonces el
 * token sellado. Un plugin solo OAuth siempre abre su diálogo, que explica por qué no está disponible.
 */
export function extensionConnectMode(
  item: ExtensionCatalogItem,
  connections: readonly ConnectionLike[] | null,
): ExtensionConnectMode {
  const hasSecret = extensionRequiresSecretConnection(item);
  const [own] = extensionOAuthConnections(item);
  if (own) {
    // Solo la principal: que se ofrezca una opcional no abre la cuenta que el plugin necesita.
    const offered = (connections?.find((c) => c.id === own.id) ?? connections?.[0])?.status !== "not_offered";
    if (offered || !hasSecret) return "oauth";
  }
  return hasSecret ? "secret" : null;
}

/** `false` solo si el servidor dice que el plugin todavía no se puede instalar (`installable: false`). */
export function extensionInstallable(item: ExtensionCatalogItem): boolean {
  return item.installable !== false;
}

/**
 * «Usar mi cuenta para los canales» aplica a un plugin con herramientas de Canal
 * (`agent_connector.tools` no vacío) y `auth` `oauth2`.
 */
export function extensionUsesAgentConnection(item: ExtensionCatalogItem): boolean {
  const tools = item.manifest?.agent_connector?.tools;
  return Array.isArray(tools) && tools.length > 0 && (item.manifest?.auth ?? []).some((entry) => entry.kind === "oauth2");
}

export type AgentConnectionView = { kind: "none" } | { kind: "me" } | { kind: "other" };

/** Quién está designado para la cara Canal, visto por quien consulta (`personId` = su `sub`). */
export function agentConnectionView(item: ExtensionCatalogItem, personId: string | null): AgentConnectionView {
  const subject = typeof item.agent_oauth_subject === "string" ? item.agent_oauth_subject.trim() : "";
  if (!subject) return { kind: "none" };
  return personId && subject === personId ? { kind: "me" } : { kind: "other" };
}

/** De qué sale la marca del plugin (`PluginMark`). */
export function extensionMarkSource(item: ExtensionCatalogItem): PluginMarkSource {
  return {
    slug: item.slug,
    icon: item.display.icon ?? item.manifest?.ui?.rail?.[0]?.icon ?? null,
    providers: (item.manifest?.connections ?? []).flatMap((conn) => conn.providers ?? []),
    isPrivate: item.publisher.tier === "organization",
    isCore: !item.removable,
  };
}

/** El nombre que el manifiesto le da a la clave que pega la persona («Token de API de Cloudflare»), o cadena vacía. */
export function extensionSecretTitle(item: ExtensionCatalogItem, lang: string): string {
  const secret = item.manifest?.auth?.find((entry) => entry.kind === "secret");
  const conn = secret && item.manifest?.connections?.find((entry) => entry.auth === secret.id);
  return localizedExtensionText(conn?.title, lang);
}

/** `true` si la extensión declara conexión de canales de mensajería (WhatsApp/Instagram/Web). */
export function extensionHasMessagingChannels(item: ExtensionCatalogItem): boolean {
  const connections = item.manifest?.connections ?? [];
  return connections.some((conn) => conn.kind === "messaging_channel");
}

/** Encuentra una extensión del catálogo a partir de un slug o proveedor (`danil://connect?provider=…`). */
export function findExtensionByIntent(
  items: readonly ExtensionCatalogItem[],
  intent: string,
): ExtensionCatalogItem | null {
  const target = intent.trim().toLowerCase();
  if (!target) return null;
  for (const item of items) {
    if (item.id.toLowerCase() === target || item.slug.toLowerCase() === target) return item;
    if (extensionOAuthConnections(item).some((conn) => conn.providers.some((p) => p.toLowerCase() === target))) return item;
    if (extensionConnectionProvider(item).toLowerCase() === target) return item;
  }
  return null;
}

export function extensionIsLocalStdio(item: ExtensionCatalogItem): boolean {
  const servers = item.manifest?.servers ?? [];
  return servers.some((entry) => entry.runtime === "local_stdio");
}

export function extensionAllowedHosts(item: ExtensionCatalogItem): string[] {
  const hosts = item.manifest?.permissions?.hosts ?? [];
  return hosts.filter((h): h is string => typeof h === "string" && h.trim().length > 0);
}

export function extensionConnectionProvider(item: ExtensionCatalogItem): string {
  const fromManifest = item.manifest?.connections?.[0]?.providers?.[0];
  return typeof fromManifest === "string" && fromManifest.trim() ? fromManifest.trim() : item.slug;
}

export function extensionSecretSlot(item: ExtensionCatalogItem): string {
  const secretAuth = item.manifest?.auth?.find((entry) => entry.kind === "secret");
  const slotName = secretAuth?.slots?.[0]?.name;
  return typeof slotName === "string" && slotName.trim() ? slotName.trim() : "api_key";
}

export function extensionSecretAuthConfig(item: ExtensionCatalogItem): ConnectorSecretAuthConfig {
  const secretAuth = item.manifest?.auth?.find((entry) => entry.kind === "secret");
  const firstSlot = secretAuth?.slots?.[0];
  const slot = typeof firstSlot?.name === "string" && firstSlot.name.trim() ? firstSlot.name.trim() : "api_key";
  const injectAs = firstSlot?.inject?.as;
  const injectName = firstSlot?.inject?.name?.trim();
  if (injectAs === "header" && injectName) {
    return { type: "header", header_name: injectName, slot };
  }
  if (injectAs === "query" && injectName) {
    return { type: "query", param_name: injectName, slot };
  }
  return { type: "bearer", slot };
}

export function localizedExtensionText(
  text: ExtensionLocalizedText | null | undefined,
  lang: string,
): string {
  if (!text) return "";
  if (lang.toLowerCase().startsWith("en") && typeof text.en === "string" && text.en.trim()) {
    return text.en.trim();
  }
  return text.es?.trim() || text.en?.trim() || "";
}

function isExtensionInInstalledSection(item: ExtensionCatalogItem): boolean {
  return item.installed || (item.status !== null && INSTALLED_ATTENTION_STATUSES.has(item.status));
}

export function partitionExtensions(items: readonly ExtensionCatalogItem[]): {
  installed: ExtensionCatalogItem[];
  available: ExtensionCatalogItem[];
} {
  const installed: ExtensionCatalogItem[] = [];
  const available: ExtensionCatalogItem[] = [];
  for (const item of items) {
    if (isExtensionInInstalledSection(item)) installed.push(item);
    else available.push(item);
  }
  installed.sort((a, b) => {
    if (a.removable !== b.removable) return a.removable ? 1 : -1;
    if (a.status === "needs_review" && b.status !== "needs_review") return -1;
    if (b.status === "needs_review" && a.status !== "needs_review") return 1;
    return a.id.localeCompare(b.id);
  });
  available.sort((a, b) => a.id.localeCompare(b.id));
  return { installed, available };
}

export function pendingExtensionProposals(proposals: readonly ExtensionProposal[]): ExtensionProposal[] {
  return proposals.filter((proposal) => proposal.status === "pending");
}

/**
 * `true` si el plan no alcanza para instalar el plugin. En Free ningún plugin de Danil se instala
 * (solo Pro y superiores, aunque el manifiesto declare `plan_minimum: "free"`); un plugin privado de
 * la organización sigue su `plan_minimum`. El servidor responde `plan_upgrade_required` igual.
 */
export function requiresPlanUpgrade(item: ExtensionCatalogItem, plan: string | null | undefined): boolean {
  if (!item.removable) return false;
  const normalizedPlan = (plan ?? "").trim().toLowerCase();
  if (normalizedPlan !== "free") return false;
  if (item.publisher.tier === "first_party") return true;
  return item.plan_minimum !== "free";
}

export function extensionFaces(item: ExtensionCatalogItem): ExtensionFace[] {
  const faces: ExtensionFace[] = [];
  if (item.tools_count > 0) faces.push("mcp");
  if (item.has_channel_face) faces.push("channel");
  if (item.has_ui_face) faces.push("ui");
  if (item.has_connections_face) faces.push("connections");
  return faces;
}

export function extensionActionErrorKind(error: unknown): ExtensionActionErrorKind {
  if (!error || typeof error !== "object") return "unknown";
  const record = error as { code?: unknown; status?: unknown; detail?: unknown };
  const code =
    typeof record.code === "string"
      ? record.code
      : typeof record.detail === "string"
        ? record.detail
        : null;
  if (code === "plan_upgrade_required") return "plan_upgrade_required";
  if (code === "organization_admin_required") return "organization_admin_required";
  if (code === "extension_not_removable") return "extension_not_removable";
  if (code === "extension_manifest_invalid") return "extension_manifest_invalid";
  if (code === "carrier_not_allowed") return "carrier_not_allowed";
  if (
    code === "unavailable" ||
    code === "route_unavailable" ||
    record.status === 404 ||
    record.status === 501 ||
    record.status === 503
  ) {
    return "unavailable";
  }
  return "unknown";
}

export function parsePrivateExtensionManifestInput(raw: string): PrivateManifestParseResult {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, error: "empty" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { ok: false, error: "invalid_json" };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, error: "not_object" };
  }
  const manifest = parsed as Record<string, unknown>;
  const id = typeof manifest.id === "string" ? manifest.id.trim() : "";
  const version = typeof manifest.version === "string" ? manifest.version.trim() : "";
  const display = manifest.display;
  const servers = manifest.servers;
  if (!id || !version || !display || typeof display !== "object" || !Array.isArray(servers) || servers.length === 0) {
    return { ok: false, error: "missing_fields" };
  }
  const hasSupportedRuntime = servers.some(
    (entry) =>
      Boolean(entry) &&
      typeof entry === "object" &&
      typeof (entry as { runtime?: unknown }).runtime === "string" &&
      PRIVATE_RUNTIMES.has((entry as { runtime: string }).runtime),
  );
  if (!hasSupportedRuntime) return { ok: false, error: "unsupported_runtime" };
  return { ok: true, manifest, id, version };
}

/** Resumen de «Disponible en» de una instalación. */
export type ExtensionWorkspaceScopeSummary =
  | { kind: "all" }
  | { kind: "this" }
  | { kind: "some"; count: number; includesActive: boolean };

/**
 * Cómo leer el alcance por workspace (`workspace_ids`, `null` o ausente = todos) desde el workspace
 * activo: todos, solo este o N workspaces (incluya o no el activo).
 */
export function extensionWorkspaceScopeSummary(
  workspaceIds: readonly string[] | null | undefined,
  activeWorkspaceId: string | null,
): ExtensionWorkspaceScopeSummary {
  if (!workspaceIds || workspaceIds.length === 0) return { kind: "all" };
  const includesActive = activeWorkspaceId !== null && workspaceIds.includes(activeWorkspaceId);
  if (workspaceIds.length === 1 && includesActive) return { kind: "this" };
  return { kind: "some", count: workspaceIds.length, includesActive };
}

/**
 * La selección que se guarda: «todos» es `null`; si no, los IDs marcados, ordenados y sin repetir,
 * conservando los que quien administra no ve en su lista (no se pierden al guardar). Una selección
 * vacía no es válida (`null` en `ok`): para quitarlo de todos, se quita el plugin.
 */
export function nextExtensionWorkspaceScope(
  all: boolean,
  checked: readonly string[],
  hiddenKept: readonly string[],
): { ok: true; value: string[] | null } | { ok: false } {
  if (all) return { ok: true, value: null };
  const ids = [...new Set([...checked, ...hiddenKept])].sort();
  return ids.length > 0 ? { ok: true, value: ids } : { ok: false };
}

/**
 * El cuerpo de `install`: una instalación nueva (sin estado o quitada) nace disponible solo en el
 * workspace activo; reactivar o reconectar no manda `workspace_ids` y conserva el alcance que tenía.
 */
export function extensionInstallPayload<P extends { workspace_ids?: string[] | null }>(
  item: Pick<ExtensionCatalogItem, "installed" | "status">,
  payload: P,
  activeWorkspaceId: string | null,
): P {
  const isNew = !item.installed && (item.status === null || item.status === "removed");
  return isNew ? { ...payload, workspace_ids: initialExtensionWorkspaceScope(activeWorkspaceId) } : payload;
}

/** El alcance con que nace una instalación nueva: el workspace activo, o todos si no hay uno. */
export function initialExtensionWorkspaceScope(activeWorkspaceId: string | null): string[] | null {
  return activeWorkspaceId && /^[1-9][0-9]{0,18}$/.test(activeWorkspaceId) ? [activeWorkspaceId] : null;
}

/**
 * Si el plugin tiene alcance por workspace: los de la organización que se pueden quitar. El núcleo
 * no se limita y uno que corre en la máquina de la persona no pasa por el Hub.
 */
export function extensionHasWorkspaceScope(item: ExtensionCatalogItem): boolean {
  return item.removable && item.install_scope !== "personal" && !extensionIsLocalStdio(item);
}

type AllowWriteRuleLike = {
  channel?: unknown;
  method?: unknown;
  path_pattern?: unknown;
  mutation_name?: unknown;
  allowed_body_keys?: unknown;
  require_body_keys?: unknown;
};

function formatAllowWriteRule(rule: AllowWriteRuleLike): string | null {
  const channel = typeof rule.channel === "string" ? rule.channel.trim().toLowerCase() : "";
  if (channel === "graphql") {
    const mut = typeof rule.mutation_name === "string" ? rule.mutation_name.trim() : "";
    return mut ? `GraphQL ${mut}` : null;
  }
  const method = typeof rule.method === "string" ? rule.method.trim().toUpperCase() : "";
  const path = typeof rule.path_pattern === "string" ? rule.path_pattern.trim() : "";
  if (!method && !path) return null;
  const base = method && path ? `${method} ${path}` : method || path;
  const extras: string[] = [];
  if (Array.isArray(rule.allowed_body_keys) && rule.allowed_body_keys.length > 0) {
    const keys = rule.allowed_body_keys.filter((k): k is string => typeof k === "string" && k.trim().length > 0);
    if (keys.length > 0) extras.push(`fields: ${keys.slice(0, 4).join(", ")}${keys.length > 4 ? ` (+${keys.length - 4})` : ""}`);
  }
  if (Array.isArray(rule.require_body_keys) && rule.require_body_keys.length > 0) {
    const keys = rule.require_body_keys.filter((k): k is string => typeof k === "string" && k.trim().length > 0);
    if (keys.length > 0) extras.push(`requires: ${keys.join(", ")}`);
  }
  return extras.length > 0 ? `${base} (${extras.join("; ")})` : base;
}

/**
 * Lista lo que un manifiesto declara poder escribir sin pedir aprobación (B1: la protección real
 * es el cierre por omisión más mostrar esta lista a quien instala el plugin).
 */
export function manifestDirectWrites(manifest: Record<string, unknown> | null | undefined): string[] {
  if (!manifest || typeof manifest !== "object") return [];
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (label: string | null) => {
    if (!label || seen.has(label)) return;
    seen.add(label);
    out.push(label);
  };
  const cli = manifest.cli;
  if (Array.isArray(cli)) {
    for (const face of cli) {
      if (!face || typeof face !== "object") continue;
      const broker = (face as { broker?: unknown }).broker;
      if (!broker || typeof broker !== "object") continue;
      const pol = (broker as { approval_policy?: unknown }).approval_policy;
      if (!pol || typeof pol !== "object") continue;
      const allow = (pol as { allow_writes?: unknown }).allow_writes;
      if (Array.isArray(allow)) {
        for (const rule of allow) {
          if (rule && typeof rule === "object") push(formatAllowWriteRule(rule as AllowWriteRuleLike));
        }
      }
    }
  }
  const tools = manifest.tools;
  if (Array.isArray(tools)) {
    for (const tool of tools) {
      if (!tool || typeof tool !== "object") continue;
      const rec = tool as { name?: unknown; axes?: { effect?: unknown } };
      const effect = typeof rec.axes?.effect === "string" ? rec.axes.effect.trim().toLowerCase() : "";
      if ((effect === "write" || effect === "mutate") && typeof rec.name === "string" && rec.name.trim()) {
        push(rec.name.trim());
      }
    }
  }
  return out;
}

/** Escrituras que un plugin del catálogo podrá hacer sin preguntar al quedar instalado. */
export function extensionDirectWrites(item: ExtensionCatalogItem): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (label: string | null) => {
    if (!label || seen.has(label)) return;
    seen.add(label);
    out.push(label);
  };
  for (const rule of item.cli_approval_policy?.allow_writes ?? []) {
    push(formatAllowWriteRule(rule));
  }
  for (const entry of manifestDirectWrites(item.manifest as Record<string, unknown> | undefined)) {
    push(entry);
  }
  return out;
}
