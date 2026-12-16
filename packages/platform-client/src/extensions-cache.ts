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

export type ExtensionPublisherTier = "first_party" | "verified" | "organization";
export type ExtensionInstallationStatus =
  | "pending_consent"
  | "active"
  | "paused"
  | "needs_reconnect"
  | "needs_review"
  | "removed";
export type ExtensionPlanMinimum = "free" | "pro" | "team" | "enterprise";
export type ExtensionSurface = "session" | "engine" | "agent_run";

export type ExtensionLocalizedText = { es: string; en?: string };
export type ExtensionPublisher = { id: string; name?: string; tier: ExtensionPublisherTier };

export type ExtensionCatalogItem = {
  id: string;
  slug: string;
  version: string;
  publisher: ExtensionPublisher;
  removable: boolean;
  default_installed: boolean;
  plan_minimum: ExtensionPlanMinimum;
  display: { name: ExtensionLocalizedText; summary: ExtensionLocalizedText; icon?: string };
  installed: boolean;
  status: ExtensionInstallationStatus | null;
  installation_id: string | null;
  tools_count: number;
  has_channel_face: boolean;
  has_ui_face: boolean;
  has_connections_face: boolean;
};

export type ExtensionsCatalogResponse = {
  organization_id: string;
  is_admin: boolean;
  plan?: string | null;
  items: ExtensionCatalogItem[];
};

export type ResolvedExtensionRailBadge = {
  source: "bridge" | "messaging_unread";
};

export type ResolvedExtensionRailEntry = {
  id: string;
  label: ExtensionLocalizedText;
  icon: string;
  screen: string;
  entry: string;
  auth_mode: "bridge" | "valet";
  badge?: ResolvedExtensionRailBadge;
};

export type PluginRailItem = {
  key: string;
  extensionId: string;
  extensionSlug: string;
  id: string;
  label: ExtensionLocalizedText;
  icon: string;
  screen: string;
  entry: string;
  authMode: "bridge" | "valet";
  badge?: ResolvedExtensionRailBadge;
};

export type ResolvedExtensionEntry = {
  extension: string;
  slug: string;
  version?: string;
  publisher_tier?: ExtensionPublisherTier;
  removable?: boolean;
  status: ExtensionInstallationStatus;
  installation_id?: string | null;
  ui?: {
    screens?: string[];
    chat?: string[];
    rail?: ResolvedExtensionRailEntry[];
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
  installed_at: string;
  updated_at: string;
};

export type InstallExtensionPayload = {
  version?: string;
  connection_id?: string | null;
  config?: Record<string, unknown>;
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
};

export type ResolvedOrgExtensionsResult = {
  installedIds: string[];
  railItems: PluginRailItem[];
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

function sanitizeCachedRailItem(raw: unknown): PluginRailItem | null {
  if (!isObject(raw)) return null;
  const extensionId = typeof raw.extensionId === "string" ? raw.extensionId.trim() : "";
  const extensionSlug = typeof raw.extensionSlug === "string" ? raw.extensionSlug.trim() : "";
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  const icon = typeof raw.icon === "string" ? raw.icon.trim() : "";
  const screen = typeof raw.screen === "string" ? raw.screen.trim() : "";
  const label = sanitizeLocalizedText(raw.label);
  const authMode = raw.authMode === "valet" ? "valet" : raw.authMode === "bridge" ? "bridge" : null;
  if (!extensionId || !extensionSlug || !RAIL_ID_RE.test(id) || !RAIL_ICON_RE.test(icon) || !RAIL_ID_RE.test(screen)) {
    return null;
  }
  if (!label || !authMode || !isSafeHttpsUrl(raw.entry)) return null;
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
    if (ext.publisher_tier === "organization") continue;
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
      const authMode = raw.auth_mode === "valet" ? "valet" : raw.auth_mode === "bridge" ? "bridge" : null;
      if (!RAIL_ID_RE.test(id) || !RAIL_ICON_RE.test(icon) || !RAIL_ID_RE.test(screen) || !label || !authMode) {
        continue;
      }
      if (!isSafeHttpsUrl(raw.entry)) continue;
      const key = `${extensionId}:${id}`;
      if (seen.has(key)) continue;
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
    return {
      organization_id: orgId,
      cached_at: parsed.cached_at,
      expires_at: parsed.expires_at,
      installed_ids,
      ...(rail_items !== undefined ? { rail_items } : {}),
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
