/**
 * Configuración › Conectores: qué servicios salen en el catálogo y en qué
 * estado está cada uno. Reglas puras, sin red ni Solid, para poder probarlas
 * con `node --test`.
 */
import type { CredentialProvider, ProviderAnswer } from "../../../../platform-client/src/credential-providers.ts";

/** El catálogo, en este orden. Zotero, Slack, Notion, Linear… no entran todavía. */
export const CONNECTORS = ["cloudflare", "drive"] as const;
export type ConnectorId = (typeof CONNECTORS)[number];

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

/** Cuánto se espera a que la autorización vuelva del navegador (el borde completa en 90 s). */
export const OAUTH_WAIT_MS = 90_000;
export const OAUTH_POLL_MS = 2_000;
