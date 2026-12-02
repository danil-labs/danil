/**
 * Configuración › Conectores: qué servicios salen en el catálogo y en qué
 * estado está cada uno. Reglas puras, sin red ni Solid, para poder probarlas
 * con `node --test`.
 */
import type { CredentialProvider, ProviderAnswer } from "../../../../platform-client/src/credential-providers.ts";

/** Conectores OAuth por WorkOS Pipes (Lote 1 a nivel personal). */
export const PIPES_CONNECTORS = ["cloudflare", "github", "linear", "jira", "confluence", "notion"] as const;
export type PipesConnectorId = (typeof PIPES_CONNECTORS)[number];

/** Conectores de Lote 1 que usan el diálogo OAuth genérico (todos menos Cloudflare, que suma token sellado y guía). */
export const OAUTH_CONNECTORS = ["github", "linear", "jira", "confluence", "notion"] as const;
export type OAuthConnectorId = (typeof OAUTH_CONNECTORS)[number];

/** El catálogo completo de Configuración › Conectores, en este orden. */
export const CONNECTORS = [...PIPES_CONNECTORS, "drive"] as const;
export type ConnectorId = (typeof CONNECTORS)[number];

/** Conectores activos hoy en el catálogo; el resto se muestra como «Próximamente». */
export const ACTIVE_CONNECTORS = ["cloudflare", "github"] as const;
export type ActiveConnectorId = (typeof ACTIVE_CONNECTORS)[number];

export function isValidCloudflareAccountId(value: string): boolean {
  const trimmed = value.trim();
  return /^[A-Za-z0-9_-]{1,128}$/.test(trimmed);
}

export type CloudflareAccountOption = { id: string; name?: string | null };

/** Etiqueta visible de una cuenta de Cloudflare sin exponer su Account ID. */
export function cloudflareAccountLabel(account: CloudflareAccountOption | null | undefined, fallback: string): string {
  return account?.name?.trim() || fallback;
}

/** Opciones del selector de cuentas de Cloudflare sin mostrar IDs crudos; desambigua nombres repetidos. */
export function cloudflareAccountOptions(
  accounts: readonly CloudflareAccountOption[],
  fallback: string,
): { id: string; label: string }[] {
  const baseLabels = accounts.map((acc) => cloudflareAccountLabel(acc, fallback));
  const counts = new Map<string, number>();
  for (const label of baseLabels) {
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  const seen = new Map<string, number>();
  return accounts.map((acc, index) => {
    const base = baseLabels[index] ?? fallback;
    if ((counts.get(base) ?? 0) <= 1) {
      return { id: acc.id, label: base };
    }
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return { id: acc.id, label: `${base} · ${n}` };
  });
}

/** Etiqueta legible de la cuenta fijada en el workspace, o `null` si no hay ninguna fijada. */
export function pinnedCloudflareAccountLabel(
  accountId: string | null | undefined,
  accounts: readonly CloudflareAccountOption[],
  fallback: string,
): string | null {
  const id = accountId?.trim();
  if (!id) return null;
  const match = accounts.find((a) => a.id === id);
  return cloudflareAccountLabel(match, fallback);
}

/** Detecta si el estado de Cloudflare cacheado en el motor quedó atrás respecto a la conexión OAuth activa. */
export function isCloudflareEngineCacheStale(
  connectedSinceIso: string | null | undefined,
  engineStatus: { connected: boolean; source: "pipes" | "api_key" | null; connected_at?: number | null } | null,
): boolean {
  if (!connectedSinceIso || !engineStatus) return false;
  const expectedMs = Date.parse(connectedSinceIso);
  if (!Number.isFinite(expectedMs)) return false;
  if (!engineStatus.connected) return true;
  if (engineStatus.source !== "pipes") return false;
  if (typeof engineStatus.connected_at !== "number" || !Number.isFinite(engineStatus.connected_at)) {
    return false;
  }
  return expectedMs > engineStatus.connected_at + 1_000;
}

export type ConnectedMenuConnector = {
  id: ActiveConnectorId;
  state: "connected" | "needs_reconnect";
  detail: string | null;
};

export function isConnectorId(value: unknown): value is ConnectorId {
  return typeof value === "string" && (CONNECTORS as readonly string[]).includes(value);
}

export function isActiveConnectorId(value: unknown): value is ActiveConnectorId {
  return typeof value === "string" && (ACTIVE_CONNECTORS as readonly string[]).includes(value);
}

export function isComingSoonConnector(id: ConnectorId): boolean {
  return !isActiveConnectorId(id);
}

/** El token de Cloudflare sellado en la cuenta (alternativa a OAuth). */
export const CLOUDFLARE_TOKEN = { kind: "api_key", provider: "cloudflare", slot: "proveedores/cloudflare-token" } as const;

/** Lo mínimo de una credencial de la cuenta para estas reglas. */
type CredentialLike = { kind: string; provider: string; slot: string };

export const isCloudflareToken = (c: CredentialLike) => c.provider === CLOUDFLARE_TOKEN.provider && c.slot === CLOUDFLARE_TOKEN.slot;

/**
 * Zotero ya no está en el catálogo ni en Control de código, salvo para quien ya
 * guardó su clave: así puede verla, rotarla o quitarla.
 */
export function hasZoteroCredential(listing: { credentials: CredentialLike[]; local_only?: { kind: string }[] } | null): boolean {
  if (!listing) return false;
  return listing.credentials.some((c) => c.kind === "zotero") || (listing.local_only ?? []).some((l) => l.kind === "zotero");
}

export type CloudflareStatus =
  | { kind: "loading" }
  /** La ventana o el borde todavía no sirven las rutas de proveedores, y no hay token. */
  | { kind: "unavailable"; code: string }
  /** La cuenta no ofrece Cloudflare. */
  | { kind: "not_offered" }
  | { kind: "failed"; code: string | null }
  | { kind: "not_connected" }
  | { kind: "needs_reconnect"; account: string | null; email: string | null }
  | { kind: "connected"; via: "oauth" | "token"; account: string | null; email: string | null; since: string | null };

/**
 * El estado de Cloudflare a partir de la lista de proveedores y del token
 * sellado. La conexión OAuth manda; el token cuenta aunque las rutas de
 * proveedores no estén disponibles todavía.
 */
export function cloudflareStatus(
  answer: ProviderAnswer<CredentialProvider[]> | null,
  token: { label: string | null; created_at: string | null } | null,
): CloudflareStatus {
  const byToken = (): CloudflareStatus | null =>
    token ? { kind: "connected", via: "token", account: token.label, email: null, since: token.created_at } : null;
  if (!answer) return byToken() ?? { kind: "loading" };
  if (answer.kind === "unavailable") return byToken() ?? { kind: "unavailable", code: answer.code };
  if (answer.kind === "failed") return byToken() ?? { kind: "failed", code: answer.code };
  const cf = answer.value.find((p) => p.provider === "cloudflare");
  if (!cf || !cf.enabled) return byToken() ?? { kind: "not_offered" };
  const c = cf.connection;
  if (c.state === "connected") return { kind: "connected", via: "oauth", account: c.account, email: c.email, since: c.connected_at };
  if (c.state === "needs_reconnect") return { kind: "needs_reconnect", account: c.account, email: c.email };
  return byToken() ?? { kind: "not_connected" };
}

export type OAuthProviderStatus =
  | { kind: "loading" }
  | { kind: "unavailable"; code: string }
  | { kind: "not_offered" }
  | { kind: "failed"; code: string | null }
  | { kind: "not_connected" }
  | { kind: "needs_reconnect"; account: string | null; email: string | null }
  | { kind: "connected"; account: string | null; email: string | null; since: string | null };

/** El estado OAuth de cualquier proveedor de WorkOS Pipes a partir de `/v1/credentials/providers`. */
export function providerStatus(
  answer: ProviderAnswer<CredentialProvider[]> | null,
  provider: string,
): OAuthProviderStatus {
  if (!answer) return { kind: "loading" };
  if (answer.kind === "unavailable") return { kind: "unavailable", code: answer.code };
  if (answer.kind === "failed") return { kind: "failed", code: answer.code };
  const entry = answer.value.find((p) => p.provider === provider);
  if (!entry || !entry.enabled) return { kind: "not_offered" };
  const c = entry.connection;
  if (c.state === "connected") return { kind: "connected", account: c.account, email: c.email, since: c.connected_at };
  if (c.state === "needs_reconnect") return { kind: "needs_reconnect", account: c.account, email: c.email };
  return { kind: "not_connected" };
}

/** Conectores activos ya conectados (OAuth o token de Cloudflare) para mostrarlos en el menú de herramientas. */
export function connectedMenuConnectors(
  answer: ProviderAnswer<CredentialProvider[]> | null,
  cloudflareTokenInfo: { label: string | null; created_at: string | null } | null,
): ConnectedMenuConnector[] {
  const out: ConnectedMenuConnector[] = [];
  for (const id of ACTIVE_CONNECTORS) {
    const status = id === "cloudflare" ? cloudflareStatus(answer, cloudflareTokenInfo) : providerStatus(answer, id);
    if (status.kind === "connected" || status.kind === "needs_reconnect") {
      const detail = [status.account, status.email].filter(Boolean).join(" · ") || null;
      out.push({ id, state: status.kind, detail });
    }
  }
  return out;
}

/** Cuánto se espera a que la autorización vuelva del navegador (el borde completa en 90 s). */
export const OAUTH_WAIT_MS = 90_000;
export const OAUTH_POLL_MS = 2_000;
