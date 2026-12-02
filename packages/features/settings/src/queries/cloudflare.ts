/**
 * Cloudflare en Configuración › Conectores: la conexión OAuth por las rutas
 * genéricas de proveedores (`platform-client/credential-providers.ts`) y el
 * token sellado por el almacén de credenciales de la cuenta.
 */
import type { Credential } from "../../../../platform-client/src/account-credentials.ts";
import { callEngine } from "../../../../engine-client/src/client.ts";
import { currentEdgeSession, edgeFetch, platformFetch } from "../../../../platform-client/src/client.ts";
import {
  connectCredentialProvider,
  deskProvidersTransport,
  disconnectCredentialProvider,
  listCredentialProviders,
  type ProvidersTransport,
  webProvidersTransport,
} from "../../../../platform-client/src/credential-providers.ts";
import { edgeTransport } from "../../../../platform-client/src/edge.ts";
import { capabilities } from "../../../../host/src/platform";
import { t } from "../../../../ui/src/lib/i18n";
import type { Failure } from "../../../../ui/src/Failure";
import { CLOUDFLARE_TOKEN, isCloudflareToken } from "../model/connectors";
import { act, credentialsBackend, credentialsView } from "./credentials-store";

declare const __DANIL_WEB_API__: { origin: string; timeoutMs: number } | undefined;

function currentTransport(): ProvidersTransport | null {
  if (capabilities().nativeWindow) return deskProvidersTransport(edgeFetch);
  if (typeof __DANIL_WEB_API__ !== "undefined" && __DANIL_WEB_API__) {
    return webProvidersTransport(edgeTransport(__DANIL_WEB_API__, (input, init) => platformFetch(input, init)));
  }
  return null;
}

const NO_TRANSPORT = { kind: "unavailable", code: "no_edge" } as const;
const OAUTH_PENDING_CONTEXT_KEY = "danil.oauth.pending_context";
const OAUTH_CONTEXT_TTL_MS = 10 * 60_000;

function currentReturnTo(): string | undefined {
  if (capabilities().nativeWindow) return "terminus://integrations/connected";
  if (typeof window !== "undefined" && window.location?.href) {
    try {
      const url = new URL(window.location.href);
      if (url.protocol === "https:" || url.protocol === "http:") return `${url.origin}/oauth/return`;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function rememberPendingOAuthContext(): void {
  if (capabilities().nativeWindow || typeof localStorage === "undefined") return;
  const context = currentEdgeSession();
  if (!context) return;
  try {
    localStorage.setItem(OAUTH_PENDING_CONTEXT_KEY, JSON.stringify({ context, expires: Date.now() + OAUTH_CONTEXT_TTL_MS }));
  } catch {
    // Ignora fallo de almacenamiento en navegación privada.
  }
}

export function readProviders() {
  const transport = currentTransport();
  return transport ? listCredentialProviders(transport) : Promise.resolve(NO_TRANSPORT);
}

export function startProviderConnection(provider: string) {
  const transport = currentTransport();
  if (!transport) return Promise.resolve(NO_TRANSPORT);
  rememberPendingOAuthContext();
  return connectCredentialProvider(transport, provider, currentReturnTo());
}

export function disconnectProviderConnection(provider: string) {
  const transport = currentTransport();
  return transport ? disconnectCredentialProvider(transport, provider) : Promise.resolve(NO_TRANSPORT);
}

export const startCloudflareConnection = () => startProviderConnection("cloudflare");

export const disconnectCloudflareConnection = () => disconnectProviderConnection("cloudflare");

/** El token de Cloudflare guardado en la cuenta para este workspace, si hay. */
export function cloudflareToken(): Credential | null {
  const v = credentialsView();
  return v.kind === "ready" ? v.listing.credentials.find(isCloudflareToken) ?? null : null;
}

/** Sellar un token nuevo: `here` si este almacén sabe crear (hoy, la web); `ready` si ya leyó las claves de la cuenta. */
export const cloudflareTokenSaving = () => ({ here: !!credentialsBackend().create, ready: credentialsView().kind === "ready" });

export function saveCloudflareToken(value: string): Promise<Failure | null> {
  return act(async (backend, workspace) => {
    const v = credentialsView();
    if (v.kind !== "ready" || !backend.create) return;
    await backend.create(
      workspace,
      { kind: CLOUDFLARE_TOKEN.kind, provider: CLOUDFLARE_TOKEN.provider, slot: CLOUDFLARE_TOKEN.slot, label: t("settings.connectors.cloudflare.token_label"), config: {} },
      value,
      v.listing,
    );
  });
}

export function deleteCloudflareToken(credential: string): Promise<Failure | null> {
  return act((backend, workspace) => backend.remove(workspace, credential));
}

export type CloudflareEngineAccount = {
  id: string;
  name?: string | null;
};

export type CloudflareEngineStatus = {
  connected: boolean;
  source: "pipes" | "api_key" | null;
  account_id: string | null;
  accounts?: CloudflareEngineAccount[];
  scopes: string[];
  expires_at?: number | null;
  connected_at?: number | null;
  error?: string | null;
};

/** Estado del intermediario local de Cloudflare en el motor para el workspace activo, o `null` si el motor no lo expone. */
export async function readCloudflareEngineStatus(): Promise<CloudflareEngineStatus | null> {
  try {
    return await callEngine<CloudflareEngineStatus>("cloudflare_account_status");
  } catch {
    return null;
  }
}

/** Fija el `CLOUDFLARE_ACCOUNT_ID` permitido para este workspace en el motor (`cloudflare_select_account`). */
export function selectCloudflareEngineAccount(accountId: string): Promise<{ account_id: string }> {
  return callEngine<{ account_id: string }>("cloudflare_select_account", { accountId });
}

/** Invalida la caché de token de Cloudflare y sesiones del broker en el motor para el workspace activo. */
export async function invalidateCloudflareEngineAccount(): Promise<void> {
  try {
    const listing = await callEngine<{ active?: string | null; workspaces?: { id: string }[] }>("list_workspaces");
    const id = listing?.active ?? listing?.workspaces?.[0]?.id;
    if (!id) return;
    await callEngine("cloudflare_account_changed", { id });
  } catch {
    // Tolerante con motores antiguos o sin conexión activa.
  }
}
