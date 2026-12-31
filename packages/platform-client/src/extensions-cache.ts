/**
 * Tipos de `/v1/extensions/*` y caché local de 24 h por organización para el
 * estado resuelto de extensiones.
 */
import type { edgeFetch } from "./client.ts";

export const CORE_EXTENSION_ID = "ai.danil.core";
export const INVENTORY_EXTENSION_ID = "ai.danil.inventory";
export const MESSAGING_EXTENSION_ID = "ai.danil.messaging";
export const EXTENSIONS_RESOLVED_TTL_MS = 24 * 60 * 60 * 1000;
export const EXTENSIONS_CHANGED_EVENT = "danil:extensions-changed";

const RESOLVED_CACHE_PREFIX = "danil.extensions.resolved.v1.";

type ExtensionPublisherTier = "first_party" | "verified" | "organization";
type ExtensionInstallationStatus =
  | "pending_consent"
  | "active"
  | "paused"
  | "needs_reconnect"
  | "needs_review"
  | "removed";
type ExtensionPlanMinimum = "free" | "pro" | "team" | "enterprise";
export type ExtensionSurface = "session" | "engine" | "agent_run";

export type ExtensionLocalizedText = { es: string; en?: string };
type ExtensionPublisher = { id: string; name?: string; tier: ExtensionPublisherTier };
type ExtensionRenderMode = "declared" | "iframe";

type DeclaredFieldKind =
  | "text"
  | "number"
  | "currency"
  | "boolean"
  | "date"
  | "image"
  | "badge"
  | "select";

type DeclaredField = {
  key: string;
  label: ExtensionLocalizedText;
  kind?: DeclaredFieldKind;
  required?: boolean;
  placeholder?: ExtensionLocalizedText;
  options?: string[];
};

type DeclaredAction = {
  id: string;
  label: ExtensionLocalizedText;
  tool: string;
  icon?: string;
  style?: "primary" | "secondary" | "danger";
};

type DeclaredView = {
  component: "table" | "form" | "card" | "list";
  tool?: string;
  data_path?: string;
  title_field?: string;
  subtitle_field?: string;
  image_field?: string;
  badge_field?: string;
  empty_message?: ExtensionLocalizedText;
  columns?: DeclaredField[];
  fields?: DeclaredField[];
  actions?: DeclaredAction[];
};

type ExtensionInstallScope = "organization" | "personal";

type ExtensionManifestAuthSlot = {
  name: string;
  inject?: { as?: "bearer" | "header" | "query"; name?: string };
};

export type ExtensionCliAllowWriteRule = {
  channel: string;
  method?: string;
  path_pattern?: string;
  mutation_name?: string;
  allowed_body_keys?: string[];
  require_body_keys?: string[];
};

export type ExtensionCliApprovalPolicySummary = {
  default_write?: string;
  allow_writes?: ExtensionCliAllowWriteRule[];
};

type ExtensionManifestSummary = {
  install_scope?: ExtensionInstallScope;
  permissions?: { hosts?: string[] };
  auth?: Array<{
    id: string;
    kind: string;
    provider?: string;
    scopes?: string[];
    slots?: ExtensionManifestAuthSlot[];
    /** Qué se podrá hacer con la cuenta, en palabras: un texto por grupo de `scopes`, en orden de pantalla. */
    permissions?: Array<{ scopes?: string[]; label?: ExtensionLocalizedText }>;
  }>;
  /** Solo lo que se usa sin cargar la entrada resuelta: el icono del riel, para un plugin sin `display.icon`. */
  ui?: { rail?: Array<{ icon?: string }> };
  servers?: Array<{ id: string; runtime: string }>;
  cli?: Array<{
    id?: string;
    broker?: { approval_policy?: ExtensionCliApprovalPolicySummary };
  }>;
  tools?: Array<{
    name?: string;
    axes?: { effect?: string };
  }>;
  connections?: Array<{
    id: string;
    kind: string;
    title?: ExtensionLocalizedText;
    /** El `auth[].id` con el que se conecta. */
    auth?: string;
    providers?: string[];
    /** Requisito previo en el proveedor; se lee con `connectionPrerequisiteOf`. */
    prerequisite?: unknown;
  }>;
  /** Cara Canal: herramientas que puede usar un agente de atención. */
  agent_connector?: { tools?: unknown[] };
  /** Limitaciones explícitas declaradas por el plugin; se leen con `extensionLimitations`. */
  limitations?: unknown;
};

export type ExtensionCatalogItem = {
  id: string;
  slug: string;
  version: string;
  publisher: ExtensionPublisher;
  removable: boolean;
  default_installed: boolean;
  default_installed_editions?: string[];
  recommended_editions?: string[];
  recommended?: boolean;
  plan_minimum: ExtensionPlanMinimum;
  install_scope?: ExtensionInstallScope;
  display: { name: ExtensionLocalizedText; summary: ExtensionLocalizedText; icon?: string };
  installed: boolean;
  /** `false` si el servidor dice que todavía no se puede instalar (p. ej. su proveedor OAuth no está disponible); ausente = `true`. */
  installable?: boolean;
  status: ExtensionInstallationStatus | null;
  installation_id: string | null;
  /** `sub` de la persona cuya cuenta OAuth usa la cara Canal; `null` si nadie está designado. */
  agent_oauth_subject?: string | null;
  tools_count: number;
  has_channel_face: boolean;
  has_ui_face: boolean;
  has_connections_face: boolean;
  /** Política declarativa de aprobaciones CLI resuelta por el Hub (para mostrar qué puede hacer sin preguntar al instalar). */
  cli_approval_policy?: ExtensionCliApprovalPolicySummary;
  manifest?: ExtensionManifestSummary;
  /** Workspaces donde está disponible (`connectors-v1` `workspaceScope`); `null` o ausente = todos. */
  workspace_ids?: string[] | null;
  /** Si está disponible en el workspace firmado de quien consulta; ausente = `true`. */
  available_in_workspace?: boolean;
};

export type ExtensionsCatalogResponse = {
  organization_id: string;
  is_admin: boolean;
  plan?: string | null;
  edition?: string | null;
  items: ExtensionCatalogItem[];
};

type ResolvedExtensionRailBadge = {
  source: "bridge" | "messaging_unread";
};

type ResolvedExtensionRailEntry = {
  id: string;
  label: ExtensionLocalizedText;
  icon: string;
  screen: string;
  render?: ExtensionRenderMode;
  entry?: string;
  auth_mode?: "bridge" | "valet";
  view?: DeclaredView;
  badge?: ResolvedExtensionRailBadge;
};

type ResolvedExtensionViewerEntry = {
  id: string;
  title: ExtensionLocalizedText;
  icon: string;
  extensions?: string[];
  mime_types?: string[];
  render: ExtensionRenderMode;
  entry?: string;
  auth_mode?: "bridge" | "valet";
  view?: DeclaredView;
  read_only?: boolean;
};

type ResolvedExtensionChatEntry = {
  id: string;
  render: ExtensionRenderMode;
  for_tools: string[];
  resource?: string;
  entry?: string;
  auth_mode?: "bridge" | "valet";
  view?: DeclaredView;
};

type ResolvedExtensionMenuEntry = {
  id: string;
  tool: string;
  label: ExtensionLocalizedText;
  icon?: string;
  place: "command_palette" | "file_context" | "chat_action";
  effect?: "read" | "write" | "payment" | "destructive" | "external_send";
  description?: string;
  input_schema?: Record<string, unknown>;
};

export type PluginRailItem = {
  key: string;
  extensionId: string;
  extensionSlug: string;
  id: string;
  label: ExtensionLocalizedText;
  icon: string;
  screen: string;
  render?: ExtensionRenderMode;
  entry: string;
  authMode: "bridge" | "valet";
  view?: DeclaredView;
  badge?: ResolvedExtensionRailBadge;
};

export type PluginViewerItem = {
  key: string;
  extensionId: string;
  extensionSlug: string;
  publisherTier?: ExtensionPublisherTier;
  id: string;
  title: ExtensionLocalizedText;
  icon: string;
  extensions: string[];
  mimeTypes: string[];
  render: ExtensionRenderMode;
  entry?: string;
  authMode?: "bridge" | "valet";
  view?: DeclaredView;
  readOnly: boolean;
};

export type PluginChatItem = {
  key: string;
  extensionId: string;
  extensionSlug: string;
  publisherTier?: ExtensionPublisherTier;
  id: string;
  forTools: string[];
  render: ExtensionRenderMode;
  resource?: string;
  entry?: string;
  authMode?: "bridge" | "valet";
  view?: DeclaredView;
};

export type PluginMenuItem = {
  key: string;
  extensionId: string;
  extensionSlug: string;
  id: string;
  tool: string;
  label: ExtensionLocalizedText;
  icon?: string;
  place: "command_palette" | "file_context" | "chat_action";
  effect?: "read" | "write" | "payment" | "destructive" | "external_send";
  description?: string;
  inputSchema?: Record<string, unknown>;
};

type ResolvedLocalArtifact = {
  id: string;
  version: string;
  targets: Record<string, { url: string; sha256: string }>;
};

type ResolvedLocalServerEntry = {
  id: string;
  artifact: string;
  command: string[];
  launch_per?: "task" | "workspace";
  artifacts: ResolvedLocalArtifact[];
  tools?: string[];
};

type ResolvedExtensionEntry = {
  extension: string;
  slug: string;
  version?: string;
  publisher_tier?: ExtensionPublisherTier;
  install_scope?: ExtensionInstallScope;
  removable?: boolean;
  status: ExtensionInstallationStatus;
  installation_id?: string | null;
  local?: ResolvedLocalServerEntry[];
  ui?: {
    screens?: string[];
    chat?: string[];
    rail?: ResolvedExtensionRailEntry[];
    viewers?: ResolvedExtensionViewerEntry[];
    chat_entries?: ResolvedExtensionChatEntry[];
    menus?: ResolvedExtensionMenuEntry[];
  };
};

export type ResolvedExtensionsDocument = {
  organization_id: string;
  workspace_id?: string | null;
  surface?: string;
  etag?: string;
  issued_at: number;
  expires_at: number;
  extensions: ResolvedExtensionEntry[];
};

export type ResolvedExtensionsResponse = {
  jws: string;
  document: ResolvedExtensionsDocument;
};

export type ExtensionProposal = {
  proposal_id: string;
  organization_id?: string;
  extension_id: string;
  requested_by_sub?: string;
  requested_by_actor: "task" | "agent_run" | "person";
  reason: string | null;
  status: "pending" | "approved" | "rejected";
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  created_at: string;
};

export type ExtensionInstallationResult = {
  installation_id: string;
  organization_id: string;
  extension_id: string;
  version: string;
  status: ExtensionInstallationStatus;
  connection_id: string | null;
  tools_sha256: string | null;
  workspace_ids?: string[] | null;
  agent_oauth_subject?: string | null;
  installed_at: string;
  updated_at: string;
};

export type InstallExtensionPayload = {
  version?: string;
  connection_id?: string | null;
  config?: Record<string, unknown>;
  /** Ausente conserva el alcance; `null` = todos los workspaces; un arreglo limita a esos workspaces. */
  workspace_ids?: string[] | null;
};

export type RegisterPrivateExtensionPayload = {
  manifest: Record<string, unknown>;
  connection_id?: string | null;
};

export type ExtensionsCallOptions = {
  context?: string | null;
  workspaceId?: string | null;
  orgId?: string | null;
  signal?: AbortSignal;
};

export type ExtensionsTransportDeps = {
  origin?: string | null;
  fetcher?: typeof fetch;
  deskFetch?: typeof edgeFetch;
  now?: () => number;
  storage?: Storage | null;
};

export type ResolvedExtensionCacheEntry = {
  organization_id: string;
  cached_at: number;
  expires_at: number;
  installed_ids: string[];
  rail_items?: PluginRailItem[];
  viewers?: PluginViewerItem[];
  chat_items?: PluginChatItem[];
  menu_items?: PluginMenuItem[];
};

export type ResolvedOrgExtensionsResult = {
  installedIds: string[];
  railItems: PluginRailItem[];
  viewers?: PluginViewerItem[];
  chatItems?: PluginChatItem[];
  menuItems?: PluginMenuItem[];
  source: "live" | "cache" | "degraded";
  organization_id: string | null;
};

export type ExtensionInstallationCheckResult = {
  installed: boolean;
  source: "live" | "cache" | "degraded_first_party" | "degraded_closed";
  organization_id: string | null;
};

export class ExtensionsApiError extends Error {
  readonly status: number;
  readonly code: string | null;
  readonly body: unknown;

  constructor(status: number, code: string | null, body: unknown = null, message?: string) {
    super(message ?? (code ? `Extensions API ${status} (${code})` : `Extensions API ${status}`));
    this.name = "ExtensionsApiError";
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function defaultStorage(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

function resolveStorage(deps?: Pick<ExtensionsTransportDeps, "storage">): Storage | null {
  return deps && "storage" in deps ? (deps.storage ?? null) : defaultStorage();
}

export function isFirstPartyExtensionId(extensionId: string): boolean {
  return extensionId.startsWith("ai.danil.");
}

const RAIL_ID_RE = /^[a-z][a-z0-9_-]{0,63}$/;
const RAIL_ICON_RE = /^[a-z][a-z0-9-]{0,63}$/;
const STANDARD_HTTPS_HOSTNAME_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;
const HTTPS_STANDARD_URL_RE = /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9](?:\/[^\s]*)?$/i;
const URL_FORBIDDEN_CHARS_RE = /[\s\x00-\x1f\x7f]/;
const URL_AUTHORITY_AT_RE = /^https:\/\/[^/?#]*@/i;

export function isSafeHttpsUrl(raw: unknown): raw is string {
  if (typeof raw !== "string" || raw.length < 11 || raw.length > 2048) return false;
  if (URL_FORBIDDEN_CHARS_RE.test(raw) || URL_AUTHORITY_AT_RE.test(raw) || !HTTPS_STANDARD_URL_RE.test(raw)) {
    return false;
  }
  try {
    const parsed = new URL(raw);
    return (
      parsed.protocol === "https:" &&
      !parsed.username &&
      !parsed.password &&
      parsed.port === "" &&
      parsed.hostname.length <= 253 &&
      STANDARD_HTTPS_HOSTNAME_RE.test(parsed.hostname.toLowerCase())
    );
  } catch {
    return false;
  }
}

function sanitizeLocalizedText(raw: unknown): ExtensionLocalizedText | null {
  if (!isObject(raw)) return null;
  if (typeof raw.es !== "string" || !raw.es.trim()) return null;
  const es = raw.es.trim().slice(0, 240);
  const en = typeof raw.en === "string" && raw.en.trim() ? raw.en.trim().slice(0, 240) : undefined;
  return en ? { es, en } : { es };
}

function sanitizeBadge(raw: unknown): ResolvedExtensionRailBadge | undefined {
  if (!isObject(raw)) return undefined;
  if (raw.source === "bridge" || raw.source === "messaging_unread") {
    return { source: raw.source };
  }
  return undefined;
}

const DECLARED_COMPONENTS = new Set(["table", "form", "card", "list"]);
const DECLARED_FIELD_KINDS = new Set(["text", "number", "currency", "boolean", "date", "image", "badge", "select"]);
const DECLARED_ACTION_STYLES = new Set(["primary", "secondary", "danger"]);
const FILE_EXT_RE = /^\.[a-z0-9]{1,16}$/;
const MIME_TYPE_RE = /^[a-z0-9.+-]+\/[a-z0-9.+_-]+$/;
const UI_RESOURCE_RE = /^ui:\/\/[a-z0-9][a-z0-9._/-]{0,127}$/;
const MENU_PLACES = new Set(["command_palette", "file_context", "chat_action"]);

function sanitizeDeclaredFields(raw: unknown): DeclaredField[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: DeclaredField[] = [];
  for (const item of raw.slice(0, 32)) {
    if (!isObject(item)) continue;
    const key = typeof item.key === "string" ? item.key.trim().slice(0, 64) : "";
    const label = sanitizeLocalizedText(item.label);
    if (!key || !label) continue;
    const kind = typeof item.kind === "string" && DECLARED_FIELD_KINDS.has(item.kind) ? (item.kind as DeclaredFieldKind) : undefined;
    const placeholder = sanitizeLocalizedText(item.placeholder) ?? undefined;
    const options = Array.isArray(item.options)
      ? item.options.filter((o): o is string => typeof o === "string" && o.length > 0 && o.length <= 120).slice(0, 50)
      : undefined;
    out.push({
      key,
      label,
      ...(kind ? { kind } : {}),
      ...(typeof item.required === "boolean" ? { required: item.required } : {}),
      ...(placeholder ? { placeholder } : {}),
      ...(options && options.length > 0 ? { options } : {}),
    });
  }
  return out.length > 0 ? out : undefined;
}

function sanitizeDeclaredActions(raw: unknown): DeclaredAction[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: DeclaredAction[] = [];
  for (const item of raw.slice(0, 8)) {
    if (!isObject(item)) continue;
    const id = typeof item.id === "string" ? item.id.trim() : "";
    const label = sanitizeLocalizedText(item.label);
    const tool = typeof item.tool === "string" ? item.tool.trim().slice(0, 128) : "";
    if (!RAIL_ID_RE.test(id) || !label || !tool) continue;
    const icon = typeof item.icon === "string" && RAIL_ICON_RE.test(item.icon) ? item.icon : undefined;
    const style =
      typeof item.style === "string" && DECLARED_ACTION_STYLES.has(item.style)
        ? (item.style as DeclaredAction["style"])
        : undefined;
    out.push({ id, label, tool, ...(icon ? { icon } : {}), ...(style ? { style } : {}) });
  }
  return out.length > 0 ? out : undefined;
}

function sanitizeDeclaredView(raw: unknown): DeclaredView | null {
  if (!isObject(raw)) return null;
  if (typeof raw.component !== "string" || !DECLARED_COMPONENTS.has(raw.component)) return null;
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 96) : undefined);
  const emptyMessage = sanitizeLocalizedText(raw.empty_message) ?? undefined;
  const columns = sanitizeDeclaredFields(raw.columns);
  const fields = sanitizeDeclaredFields(raw.fields);
  const actions = sanitizeDeclaredActions(raw.actions);
  return {
    component: raw.component as DeclaredView["component"],
    ...(str(raw.tool) ? { tool: str(raw.tool) } : {}),
    ...(str(raw.data_path) ? { data_path: str(raw.data_path) } : {}),
    ...(str(raw.title_field) ? { title_field: str(raw.title_field) } : {}),
    ...(str(raw.subtitle_field) ? { subtitle_field: str(raw.subtitle_field) } : {}),
    ...(str(raw.image_field) ? { image_field: str(raw.image_field) } : {}),
    ...(str(raw.badge_field) ? { badge_field: str(raw.badge_field) } : {}),
    ...(emptyMessage ? { empty_message: emptyMessage } : {}),
    ...(columns ? { columns } : {}),
    ...(fields ? { fields } : {}),
    ...(actions ? { actions } : {}),
  };
}

function sanitizeCachedRailItem(raw: unknown): PluginRailItem | null {
  if (!isObject(raw)) return null;
  const extensionId = typeof raw.extensionId === "string" ? raw.extensionId.trim() : "";
  const extensionSlug = typeof raw.extensionSlug === "string" ? raw.extensionSlug.trim() : "";
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  const icon = typeof raw.icon === "string" ? raw.icon.trim() : "";
  const screen = typeof raw.screen === "string" ? raw.screen.trim() : "";
  const label = sanitizeLocalizedText(raw.label);
  if (!extensionId || !extensionSlug || !RAIL_ID_RE.test(id) || !RAIL_ICON_RE.test(icon) || !RAIL_ID_RE.test(screen) || !label) {
    return null;
  }
  if (raw.render === "declared") {
    const view = sanitizeDeclaredView(raw.view);
    if (!view) return null;
    const badge = sanitizeBadge(raw.badge);
    return {
      key: `${extensionId}:${id}`,
      extensionId,
      extensionSlug,
      id,
      label,
      icon,
      screen,
      render: "declared",
      entry: "",
      authMode: "bridge",
      view,
      ...(badge && badge.source !== "bridge" ? { badge } : {}),
    };
  }
  const authMode = raw.authMode === "valet" ? "valet" : raw.authMode === "bridge" ? "bridge" : null;
  if (!authMode || !isSafeHttpsUrl(raw.entry)) return null;
  const badge = sanitizeBadge(raw.badge);
  return {
    key: `${extensionId}:${id}`,
    extensionId,
    extensionSlug,
    id,
    label,
    icon,
    screen,
    entry: raw.entry,
    authMode,
    ...(badge ? { badge } : {}),
  };
}

/** Extrae y valida las entradas de riel (`ui.rail[]`) de las extensiones activas del documento resuelto. */
export function extractResolvedRailItems(
  doc: Pick<ResolvedExtensionsDocument, "extensions"> | null | undefined,
): PluginRailItem[] {
  if (!doc || !Array.isArray(doc.extensions)) return [];
  const items: PluginRailItem[] = [];
  const seen = new Set<string>();
  for (const ext of doc.extensions) {
    if (!ext || ext.status !== "active" || typeof ext.extension !== "string" || !ext.extension.trim()) continue;
    const isOrgTier = ext.publisher_tier === "organization";
    const extensionId = ext.extension.trim();
    const extensionSlug = typeof ext.slug === "string" && ext.slug.trim() ? ext.slug.trim() : extensionId;
    const rail = ext.ui?.rail;
    if (!Array.isArray(rail)) continue;
    for (const raw of rail) {
      if (!isObject(raw)) continue;
      const id = typeof raw.id === "string" ? raw.id.trim() : "";
      const icon = typeof raw.icon === "string" ? raw.icon.trim() : "";
      const screen = typeof raw.screen === "string" ? raw.screen.trim() : "";
      const label = sanitizeLocalizedText(raw.label);
      if (!RAIL_ID_RE.test(id) || !RAIL_ICON_RE.test(icon) || !RAIL_ID_RE.test(screen) || !label) continue;
      const key = `${extensionId}:${id}`;
      if (seen.has(key)) continue;

      if (raw.render === "declared") {
        const view = sanitizeDeclaredView(raw.view);
        if (!view) continue;
        seen.add(key);
        const badge = sanitizeBadge(raw.badge);
        items.push({
          key,
          extensionId,
          extensionSlug,
          id,
          label,
          icon,
          screen,
          render: "declared",
          entry: "",
          authMode: "bridge",
          view,
          ...(badge && badge.source !== "bridge" ? { badge } : {}),
        });
        continue;
      }

      if (isOrgTier) continue;
      const authMode = raw.auth_mode === "valet" ? "valet" : raw.auth_mode === "bridge" ? "bridge" : null;
      if (!authMode || !isSafeHttpsUrl(raw.entry)) continue;
      seen.add(key);
      const badge = sanitizeBadge(raw.badge);
      items.push({
        key,
        extensionId,
        extensionSlug,
        id,
        label,
        icon,
        screen,
        entry: raw.entry,
        authMode,
        ...(badge ? { badge } : {}),
      });
    }
  }
  return items;
}

/** Extrae y valida visores de archivos (`ui.viewers[]`) de extensiones activas. */
export function extractResolvedViewers(
  doc: Pick<ResolvedExtensionsDocument, "extensions"> | null | undefined,
): PluginViewerItem[] {
  if (!doc || !Array.isArray(doc.extensions)) return [];
  const out: PluginViewerItem[] = [];
  const seen = new Set<string>();
  for (const ext of doc.extensions) {
    if (!ext || ext.status !== "active" || typeof ext.extension !== "string" || !ext.extension.trim()) continue;
    const isOrgTier = ext.publisher_tier === "organization";
    const extensionId = ext.extension.trim();
    const extensionSlug = typeof ext.slug === "string" && ext.slug.trim() ? ext.slug.trim() : extensionId;
    const viewers = ext.ui?.viewers;
    if (!Array.isArray(viewers)) continue;
    for (const raw of viewers) {
      if (!isObject(raw)) continue;
      const id = typeof raw.id === "string" ? raw.id.trim() : "";
      const icon = typeof raw.icon === "string" ? raw.icon.trim() : "";
      const title = sanitizeLocalizedText(raw.title);
      if (!RAIL_ID_RE.test(id) || !RAIL_ICON_RE.test(icon) || !title) continue;
      const extensions = Array.isArray(raw.extensions)
        ? raw.extensions.filter((e): e is string => typeof e === "string" && FILE_EXT_RE.test(e.toLowerCase())).map((e) => e.toLowerCase())
        : [];
      const mimeTypes = Array.isArray(raw.mime_types)
        ? raw.mime_types.filter((m): m is string => typeof m === "string" && MIME_TYPE_RE.test(m.toLowerCase())).map((m) => m.toLowerCase())
        : [];
      if (extensions.length === 0 && mimeTypes.length === 0) continue;
      const key = `${extensionId}:${id}`;
      if (seen.has(key)) continue;
      const readOnly = raw.read_only !== false;

      if (raw.render === "declared") {
        const view = sanitizeDeclaredView(raw.view);
        if (!view) continue;
        seen.add(key);
        out.push({ key, extensionId, extensionSlug, ...(ext.publisher_tier ? { publisherTier: ext.publisher_tier } : {}), id, title, icon, extensions, mimeTypes, render: "declared", view, readOnly });
      } else if (raw.render === "iframe" && !isOrgTier) {
        const authMode = raw.auth_mode === "valet" ? "valet" : raw.auth_mode === "bridge" ? "bridge" : null;
        if (!authMode || !isSafeHttpsUrl(raw.entry)) continue;
        seen.add(key);
        out.push({ key, extensionId, extensionSlug, ...(ext.publisher_tier ? { publisherTier: ext.publisher_tier } : {}), id, title, icon, extensions, mimeTypes, render: "iframe", entry: raw.entry, authMode, readOnly });
      }
    }
  }
  return out;
}

/** Extrae y valida tarjetas de chat (`ui.chat_entries[]`) de extensiones activas. */
export function extractResolvedChatItems(
  doc: Pick<ResolvedExtensionsDocument, "extensions"> | null | undefined,
): PluginChatItem[] {
  if (!doc || !Array.isArray(doc.extensions)) return [];
  const out: PluginChatItem[] = [];
  const seen = new Set<string>();
  for (const ext of doc.extensions) {
    if (!ext || ext.status !== "active" || typeof ext.extension !== "string" || !ext.extension.trim()) continue;
    const isOrgTier = ext.publisher_tier === "organization";
    const extensionId = ext.extension.trim();
    const extensionSlug = typeof ext.slug === "string" && ext.slug.trim() ? ext.slug.trim() : extensionId;
    const chatEntries = ext.ui?.chat_entries;
    if (!Array.isArray(chatEntries)) continue;
    for (const raw of chatEntries) {
      if (!isObject(raw)) continue;
      const id = typeof raw.id === "string" ? raw.id.trim() : "";
      const forTools = Array.isArray(raw.for_tools)
        ? raw.for_tools.filter((t): t is string => typeof t === "string" && t.trim().length > 0).map((t) => t.trim())
        : [];
      if (!RAIL_ID_RE.test(id) || forTools.length === 0) continue;
      const key = `${extensionId}:${id}`;
      if (seen.has(key)) continue;

      if (raw.render === "declared") {
        const view = sanitizeDeclaredView(raw.view);
        if (!view) continue;
        seen.add(key);
        out.push({ key, extensionId, extensionSlug, ...(ext.publisher_tier ? { publisherTier: ext.publisher_tier } : {}), id, forTools, render: "declared", view });
      } else if (raw.render === "iframe" && !isOrgTier) {
        if (raw.entry && raw.resource) continue;
        if (isSafeHttpsUrl(raw.entry)) {
          const authMode = raw.auth_mode === "valet" ? "valet" : raw.auth_mode === "bridge" ? "bridge" : null;
          if (!authMode) continue;
          seen.add(key);
          out.push({ key, extensionId, extensionSlug, ...(ext.publisher_tier ? { publisherTier: ext.publisher_tier } : {}), id, forTools, render: "iframe", entry: raw.entry, authMode });
        } else if (typeof raw.resource === "string" && UI_RESOURCE_RE.test(raw.resource)) {
          seen.add(key);
          out.push({ key, extensionId, extensionSlug, ...(ext.publisher_tier ? { publisherTier: ext.publisher_tier } : {}), id, forTools, render: "iframe", resource: raw.resource });
        }
      }
    }
  }
  return out;
}

/** Extrae y valida acciones de menú (`ui.menus[]`) de extensiones activas. */
export function extractResolvedMenuItems(
  doc: Pick<ResolvedExtensionsDocument, "extensions"> | null | undefined,
): PluginMenuItem[] {
  if (!doc || !Array.isArray(doc.extensions)) return [];
  const out: PluginMenuItem[] = [];
  const seen = new Set<string>();
  for (const ext of doc.extensions) {
    if (!ext || ext.status !== "active" || typeof ext.extension !== "string" || !ext.extension.trim()) continue;
    const extensionId = ext.extension.trim();
    const extensionSlug = typeof ext.slug === "string" && ext.slug.trim() ? ext.slug.trim() : extensionId;
    const menus = ext.ui?.menus;
    if (!Array.isArray(menus)) continue;
    for (const raw of menus) {
      if (!isObject(raw)) continue;
      const id = typeof raw.id === "string" ? raw.id.trim() : "";
      const tool = typeof raw.tool === "string" ? raw.tool.trim() : "";
      const label = sanitizeLocalizedText(raw.label);
      const place = typeof raw.place === "string" && MENU_PLACES.has(raw.place) ? (raw.place as PluginMenuItem["place"]) : null;
      if (!RAIL_ID_RE.test(id) || !tool || !label || !place) continue;
      const key = `${extensionId}:${id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const icon = typeof raw.icon === "string" && RAIL_ICON_RE.test(raw.icon) ? raw.icon : undefined;
      const description = typeof raw.description === "string" ? raw.description.slice(0, 160) : undefined;
      const inputSchema = isObject(raw.input_schema) ? raw.input_schema : undefined;
      out.push({
        key,
        extensionId,
        extensionSlug,
        id,
        tool,
        label,
        ...(icon ? { icon } : {}),
        place,
        ...(typeof raw.effect === "string" ? { effect: raw.effect as PluginMenuItem["effect"] } : {}),
        ...(description ? { description } : {}),
        ...(inputSchema ? { inputSchema } : {}),
      });
    }
  }
  return out;
}

/** Devuelve los visores de plugin que aplican a una ruta de archivo (por extensión o MIME). */
export function matchPluginViewersForFile(
  viewers: readonly PluginViewerItem[],
  filePath: string,
  mimeType?: string | null,
): PluginViewerItem[] {
  const dot = filePath.lastIndexOf(".");
  const ext = dot > 0 ? filePath.slice(dot).toLowerCase() : "";
  const mime = mimeType ? mimeType.toLowerCase().trim() : "";
  return viewers.filter(
    (v) => (ext !== "" && v.extensions.includes(ext)) || (mime !== "" && v.mimeTypes.includes(mime)),
  );
}

/** Devuelve la primera tarjeta de chat de plugin que corresponde al nombre de una herramienta MCP/extensión. */
export function matchPluginChatItemForTool(
  chatItems: readonly PluginChatItem[],
  toolName: string,
): PluginChatItem | null {
  const clean = toolName.trim();
  if (!clean) return null;
  const suffix = clean.includes("__") ? clean.slice(clean.lastIndexOf("__") + 2) : clean;
  return (
    chatItems.find((c) => c.forTools.includes(clean) || c.forTools.includes(suffix)) ?? null
  );
}

export function resolveLocalizedRailLabel(label: ExtensionLocalizedText, locale: string): string {
  const lower = locale.toLowerCase();
  if (lower.startsWith("en") && label.en?.trim()) return label.en.trim();
  return label.es;
}

export function isExtensionInstalledInResolved(
  doc: Pick<ResolvedExtensionsDocument, "extensions"> | null | undefined,
  extensionId: string,
): boolean {
  if (!doc || !Array.isArray(doc.extensions)) return false;
  return doc.extensions.some((entry) => entry.extension === extensionId && entry.status === "active");
}

const VALID_PUBLISHER_TIERS = new Set<string>(["first_party", "verified", "organization"]);
const VALID_MENU_EFFECTS = new Set<string>(["read", "write", "payment", "destructive", "external_send"]);

function sanitizeCachedTier(raw: unknown): ExtensionPublisherTier | undefined {
  return typeof raw === "string" && VALID_PUBLISHER_TIERS.has(raw) ? (raw as ExtensionPublisherTier) : undefined;
}

function sanitizeCachedViewerItem(raw: unknown): PluginViewerItem | null {
  if (!isObject(raw)) return null;
  const extensionId = typeof raw.extensionId === "string" ? raw.extensionId.trim() : "";
  const extensionSlug = typeof raw.extensionSlug === "string" && raw.extensionSlug.trim() ? raw.extensionSlug.trim() : extensionId;
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  const icon = typeof raw.icon === "string" ? raw.icon.trim() : "";
  const title = sanitizeLocalizedText(raw.title);
  if (!extensionId || !RAIL_ID_RE.test(id) || !RAIL_ICON_RE.test(icon) || !title) return null;
  const extensions = Array.isArray(raw.extensions)
    ? raw.extensions.filter((e): e is string => typeof e === "string" && FILE_EXT_RE.test(e.toLowerCase())).map((e) => e.toLowerCase())
    : [];
  const mimeTypes = Array.isArray(raw.mimeTypes)
    ? raw.mimeTypes.filter((m): m is string => typeof m === "string" && MIME_TYPE_RE.test(m.toLowerCase())).map((m) => m.toLowerCase())
    : [];
  if (extensions.length === 0 && mimeTypes.length === 0) return null;
  const publisherTier = sanitizeCachedTier(raw.publisherTier);
  const readOnly = raw.readOnly !== false;
  const key = `${extensionId}:${id}`;
  if (raw.render === "declared") {
    const view = sanitizeDeclaredView(raw.view);
    if (!view) return null;
    return { key, extensionId, extensionSlug, ...(publisherTier ? { publisherTier } : {}), id, title, icon, extensions, mimeTypes, render: "declared", view, readOnly };
  }
  if (raw.render === "iframe" && publisherTier !== "organization") {
    const authMode = raw.authMode === "valet" ? "valet" : raw.authMode === "bridge" ? "bridge" : null;
    if (!authMode || !isSafeHttpsUrl(raw.entry)) return null;
    return { key, extensionId, extensionSlug, ...(publisherTier ? { publisherTier } : {}), id, title, icon, extensions, mimeTypes, render: "iframe", entry: raw.entry, authMode, readOnly };
  }
  return null;
}

function sanitizeCachedChatItem(raw: unknown): PluginChatItem | null {
  if (!isObject(raw)) return null;
  const extensionId = typeof raw.extensionId === "string" ? raw.extensionId.trim() : "";
  const extensionSlug = typeof raw.extensionSlug === "string" && raw.extensionSlug.trim() ? raw.extensionSlug.trim() : extensionId;
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  const forTools = Array.isArray(raw.forTools)
    ? raw.forTools.filter((t): t is string => typeof t === "string" && t.trim().length > 0).map((t) => t.trim())
    : [];
  if (!extensionId || !RAIL_ID_RE.test(id) || forTools.length === 0) return null;
  const publisherTier = sanitizeCachedTier(raw.publisherTier);
  const key = `${extensionId}:${id}`;
  if (raw.render === "declared") {
    const view = sanitizeDeclaredView(raw.view);
    if (!view) return null;
    return { key, extensionId, extensionSlug, ...(publisherTier ? { publisherTier } : {}), id, forTools, render: "declared", view };
  }
  if (raw.render === "iframe" && publisherTier !== "organization") {
    if (raw.entry && raw.resource) return null;
    if (isSafeHttpsUrl(raw.entry)) {
      const authMode = raw.authMode === "valet" ? "valet" : raw.authMode === "bridge" ? "bridge" : null;
      if (!authMode) return null;
      return { key, extensionId, extensionSlug, ...(publisherTier ? { publisherTier } : {}), id, forTools, render: "iframe", entry: raw.entry, authMode };
    }
    if (typeof raw.resource === "string" && UI_RESOURCE_RE.test(raw.resource)) {
      return { key, extensionId, extensionSlug, ...(publisherTier ? { publisherTier } : {}), id, forTools, render: "iframe", resource: raw.resource };
    }
  }
  return null;
}

function sanitizeCachedMenuItem(raw: unknown): PluginMenuItem | null {
  if (!isObject(raw)) return null;
  const extensionId = typeof raw.extensionId === "string" ? raw.extensionId.trim() : "";
  const extensionSlug = typeof raw.extensionSlug === "string" && raw.extensionSlug.trim() ? raw.extensionSlug.trim() : extensionId;
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  const tool = typeof raw.tool === "string" ? raw.tool.trim() : "";
  const label = sanitizeLocalizedText(raw.label);
  const place = typeof raw.place === "string" && MENU_PLACES.has(raw.place) ? (raw.place as PluginMenuItem["place"]) : null;
  if (!extensionId || !RAIL_ID_RE.test(id) || !tool || !label || !place) return null;
  const icon = typeof raw.icon === "string" && RAIL_ICON_RE.test(raw.icon) ? raw.icon : undefined;
  const effect = typeof raw.effect === "string" && VALID_MENU_EFFECTS.has(raw.effect) ? (raw.effect as PluginMenuItem["effect"]) : undefined;
  const description = typeof raw.description === "string" ? raw.description.slice(0, 160) : undefined;
  const inputSchema = isObject(raw.inputSchema) ? raw.inputSchema : undefined;
  return {
    key: `${extensionId}:${id}`,
    extensionId,
    extensionSlug,
    id,
    tool,
    label,
    ...(icon ? { icon } : {}),
    place,
    ...(effect ? { effect } : {}),
    ...(description ? { description } : {}),
    ...(inputSchema ? { inputSchema } : {}),
  };
}

function cacheKey(orgId: string): string {
  return `${RESOLVED_CACHE_PREFIX}${orgId}`;
}

export function readCachedResolvedExtensions(
  orgId: string | null | undefined,
  deps?: Pick<ExtensionsTransportDeps, "now" | "storage">,
): ResolvedExtensionCacheEntry | null {
  if (!orgId) return null;
  const storage = resolveStorage(deps);
  if (!storage) return null;
  const now = deps?.now ?? Date.now;
  try {
    const raw = storage.getItem(cacheKey(orgId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!isObject(parsed)) return null;
    if (
      parsed.organization_id !== orgId ||
      typeof parsed.cached_at !== "number" ||
      typeof parsed.expires_at !== "number" ||
      !Array.isArray(parsed.installed_ids)
    ) {
      return null;
    }
    if (now() >= parsed.expires_at) {
      storage.removeItem(cacheKey(orgId));
      return null;
    }
    const installed_ids = parsed.installed_ids.filter((id): id is string => typeof id === "string" && id.length > 0);
    const rail_items = Array.isArray(parsed.rail_items)
      ? parsed.rail_items.map(sanitizeCachedRailItem).filter((item): item is PluginRailItem => item !== null)
      : undefined;
    const viewers = Array.isArray(parsed.viewers)
      ? parsed.viewers.map(sanitizeCachedViewerItem).filter((item): item is PluginViewerItem => item !== null)
      : undefined;
    const chat_items = Array.isArray(parsed.chat_items)
      ? parsed.chat_items.map(sanitizeCachedChatItem).filter((item): item is PluginChatItem => item !== null)
      : undefined;
    const menu_items = Array.isArray(parsed.menu_items)
      ? parsed.menu_items.map(sanitizeCachedMenuItem).filter((item): item is PluginMenuItem => item !== null)
      : undefined;
    return {
      organization_id: orgId,
      cached_at: parsed.cached_at,
      expires_at: parsed.expires_at,
      installed_ids,
      ...(rail_items !== undefined ? { rail_items } : {}),
      ...(viewers !== undefined ? { viewers } : {}),
      ...(chat_items !== undefined ? { chat_items } : {}),
      ...(menu_items !== undefined ? { menu_items } : {}),
    };
  } catch {
    return null;
  }
}

export function writeCachedResolvedExtensions(
  orgId: string,
  installedIds: readonly string[],
  options?: {
    now?: () => number;
    expiresAtMs?: number;
    storage?: Storage | null;
    railItems?: readonly PluginRailItem[];
    viewers?: readonly PluginViewerItem[];
    chatItems?: readonly PluginChatItem[];
    menuItems?: readonly PluginMenuItem[];
  },
): void {
  if (!orgId) return;
  const storage = resolveStorage(options);
  if (!storage) return;
  const nowMs = (options?.now ?? Date.now)();
  const maxExpiry = nowMs + EXTENSIONS_RESOLVED_TTL_MS;
  const expiresAt =
    typeof options?.expiresAtMs === "number" && Number.isFinite(options.expiresAtMs) && options.expiresAtMs > nowMs
      ? Math.min(options.expiresAtMs, maxExpiry)
      : maxExpiry;
  const uniqueIds = [...new Set(installedIds.filter((id) => typeof id === "string" && id.length > 0))];
  const entry: ResolvedExtensionCacheEntry = {
    organization_id: orgId,
    cached_at: nowMs,
    expires_at: expiresAt,
    installed_ids: uniqueIds,
    ...(options?.railItems ? { rail_items: [...options.railItems] } : {}),
    ...(options?.viewers ? { viewers: [...options.viewers] } : {}),
    ...(options?.chatItems ? { chat_items: [...options.chatItems] } : {}),
    ...(options?.menuItems ? { menu_items: [...options.menuItems] } : {}),
  };
  try {
    storage.setItem(cacheKey(orgId), JSON.stringify(entry));
  } catch {
    // Almacenamiento lleno o bloqueado: la memoria del proceso mantiene el estado.
  }
}

export function clearCachedResolvedExtensions(
  orgId?: string | null,
  deps?: Pick<ExtensionsTransportDeps, "storage">,
): void {
  const storage = resolveStorage(deps);
  if (!storage) return;
  try {
    if (orgId) {
      storage.removeItem(cacheKey(orgId));
      return;
    }
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (k?.startsWith(RESOLVED_CACHE_PREFIX)) keys.push(k);
    }
    for (const k of keys) storage.removeItem(k);
  } catch {
    // Sin acceso a storage.
  }
}

export function peekExtensionInstallation(
  orgId: string | null | undefined,
  extensionId: string,
  deps?: Pick<ExtensionsTransportDeps, "now" | "storage">,
): boolean | null {
  const cached = readCachedResolvedExtensions(orgId, deps);
  return cached ? cached.installed_ids.includes(extensionId) : null;
}

export type ActiveExtensionUiSnapshot = {
  orgId: string | null;
  contextId: string | null;
  workspaceId: string | null;
  viewers: readonly PluginViewerItem[];
  chatItems: readonly PluginChatItem[];
  menuItems: readonly PluginMenuItem[];
};

const EMPTY_UI_SNAPSHOT: ActiveExtensionUiSnapshot = {
  orgId: null,
  contextId: null,
  workspaceId: null,
  viewers: [],
  chatItems: [],
  menuItems: [],
};

let activeUiSnapshot: ActiveExtensionUiSnapshot = EMPTY_UI_SNAPSHOT;
const activeUiListeners = new Set<(snapshot: ActiveExtensionUiSnapshot) => void>();

export function getActiveExtensionUiSnapshot(): ActiveExtensionUiSnapshot {
  return activeUiSnapshot;
}

export function setActiveExtensionUiSnapshot(next: ActiveExtensionUiSnapshot): void {
  activeUiSnapshot = next;
  for (const listener of activeUiListeners) {
    try {
      listener(next);
    } catch {
      // No interrumpir otros suscriptores.
    }
  }
}

export function subscribeActiveExtensionUiSnapshot(
  listener: (snapshot: ActiveExtensionUiSnapshot) => void,
): () => void {
  activeUiListeners.add(listener);
  return () => {
    activeUiListeners.delete(listener);
  };
}
