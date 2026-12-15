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

export type ResolvedExtensionEntry = {
  extension: string;
  slug: string;
  version?: string;
  publisher_tier?: ExtensionPublisherTier;
  removable?: boolean;
  status: ExtensionInstallationStatus;
  installation_id?: string | null;
  ui?: { screens?: string[]; chat?: string[] };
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
    return { organization_id: orgId, cached_at: parsed.cached_at, expires_at: parsed.expires_at, installed_ids };
  } catch {
    return null;
  }
}

export function writeCachedResolvedExtensions(
  orgId: string,
  installedIds: readonly string[],
  options?: { now?: () => number; expiresAtMs?: number; storage?: Storage | null },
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
