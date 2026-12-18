/**
 * Conexiones OAuth personales por WorkOS Pipes (`/v1/credentials/providers`)
 * usadas en Configuración › Conectores.
 */
import { activeEdgeContextId, edgeFetch, platformFetch } from "../../../../platform-client/src/client.ts";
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
import { LEGACY_TASK_LINK_SCHEME } from "../../../../ui/src/lib/legacyCompat";

declare const __DANIL_WEB_API__: { origin: string; timeoutMs: number } | undefined;

function currentTransport(): ProvidersTransport | null {
  if (capabilities().nativeWindow) return deskProvidersTransport(edgeFetch);
  if (typeof __DANIL_WEB_API__ !== "undefined" && __DANIL_WEB_API__) {
    return webProvidersTransport(edgeTransport(__DANIL_WEB_API__, (input, init) => platformFetch(input, init)));
  }
  return null;
}

const NO_TRANSPORT = { kind: "unavailable", code: "no_edge" } as const;
const PENDING_RETURN_CONTEXT_KEY = "danil.oauth.pending_context";
const RETURN_CONTEXT_TTL_MS = 10 * 60_000;

function currentReturnTo(): string | undefined {
  if (capabilities().nativeWindow) return `${LEGACY_TASK_LINK_SCHEME}://integrations/connected`;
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
  const activeGroupId = activeEdgeContextId();
  if (!activeGroupId) return;
  try {
    localStorage.setItem(
      PENDING_RETURN_CONTEXT_KEY,
      JSON.stringify({ context: activeGroupId, expires: Date.now() + RETURN_CONTEXT_TTL_MS }),
    );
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
