/**
 * Lectura de las conexiones OAuth personales de `credentials` (`/v1/credentials/providers`) para el
 * menú de herramientas, y el `return_to` de un flujo OAuth iniciado desde la app.
 */
import { activeEdgeContextId, edgeFetch, platformFetch } from "../../../../platform-client/src/client.ts";
import {
  deskProvidersTransport,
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

/**
 * A dónde vuelve el navegador al terminar un flujo OAuth: el esquema de Desk o `/oauth/return` en la web.
 * `serverCompletes`: el servidor ya cerró la conexión antes de volver (acción `navigate`), así que la
 * página de vuelta solo confirma (`?completed=1`) en vez de canjear un `connect_code`.
 */
export function currentReturnTo(serverCompletes = false): string | undefined {
  if (capabilities().nativeWindow) return `${LEGACY_TASK_LINK_SCHEME}://integrations/connected`;
  if (typeof window !== "undefined" && window.location?.href) {
    try {
      const url = new URL(window.location.href);
      if (url.protocol === "https:" || url.protocol === "http:") return `${url.origin}/oauth/return${serverCompletes ? "?completed=1" : ""}`;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/** Web: recuerda la organización activa para que `/oauth/return` vuelva a ella. */
export function rememberPendingOAuthContext(): void {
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
