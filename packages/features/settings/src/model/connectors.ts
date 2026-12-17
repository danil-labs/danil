/**
 * Configuración › Conectores: qué servicios salen en el catálogo y en qué
 * estado está cada uno. Reglas puras, sin red ni Solid, para poder probarlas
 * con `node --test`.
 *
 * Cloudflare vive ahora como plugin de primera parte (`ai.danil.cloudflare`)
 * en Configuración › Extensiones.
 */
import type { CredentialProvider, ProviderAnswer } from "../../../../platform-client/src/credential-providers.ts";

/** Conectores OAuth por WorkOS Pipes (Lote 1 a nivel personal). */
export const PIPES_CONNECTORS = ["github", "linear", "jira", "confluence", "notion"] as const;
export type PipesConnectorId = (typeof PIPES_CONNECTORS)[number];

/** Conectores de Lote 1 que usan el diálogo OAuth genérico. */
export const OAUTH_CONNECTORS = ["github", "linear", "jira", "confluence", "notion"] as const;
export type OAuthConnectorId = (typeof OAUTH_CONNECTORS)[number];

/** El catálogo completo de Configuración › Conectores, en este orden. */
export const CONNECTORS = [...PIPES_CONNECTORS, "drive"] as const;
export type ConnectorId = (typeof CONNECTORS)[number];

/** Conectores activos hoy en el catálogo; el resto se muestra como «Próximamente». */
export const ACTIVE_CONNECTORS = ["github"] as const;
export type ActiveConnectorId = (typeof ACTIVE_CONNECTORS)[number];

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

/** Lo mínimo de una credencial de la cuenta para estas reglas. */
type CredentialLike = { kind: string; provider: string; slot: string };

/**
 * Zotero ya no está en el catálogo ni en Control de código, salvo para quien ya
 * guardó su clave: así puede verla, rotarla o quitarla.
 */
export function hasZoteroCredential(listing: { credentials: CredentialLike[]; local_only?: { kind: string }[] } | null): boolean {
  if (!listing) return false;
  return listing.credentials.some((c) => c.kind === "zotero") || (listing.local_only ?? []).some((l) => l.kind === "zotero");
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

/** Conectores activos ya conectados para mostrarlos en el menú de herramientas. */
export function connectedMenuConnectors(
  answer: ProviderAnswer<CredentialProvider[]> | null,
): ConnectedMenuConnector[] {
  const out: ConnectedMenuConnector[] = [];
  for (const id of ACTIVE_CONNECTORS) {
    const status = providerStatus(answer, id);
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
