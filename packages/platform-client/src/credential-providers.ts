/**
 * Las conexiones OAuth de la persona con un proveedor (WorkOS Pipes en el
 * servicio `credentials`, rutas genéricas `/v1/credentials/providers*` del
 * borde): qué proveedores ofrece la cuenta, iniciar la conexión y desconectar.
 * La primera consumidora es Cloudflare en Configuración › Conectores.
 *
 * El contrato vendorizado (`contract/openapi.json`) solo fija el mínimo
 * tolerante: `items[].provider`, `enabled` y una `connection` que puede ser
 * objeto, cadena o `null`. Todo lo demás se lee como opcional (regla 10).
 *
 * En la ventana va por `danil_edge_fetch`, que solo admite su lista cerrada de
 * rutas: mientras esa lista no traiga estas, la ventana contesta
 * `route_unavailable` y la pantalla lo dice en vez de fallar.
 */
import type { EdgeMethod, EdgeReply } from "./client.ts";
import { EdgeError, type EdgeTransport } from "./edge.ts";
import { newIdempotencyKey, withIdempotencyKey } from "./idempotency.ts";

export type ProviderConnectionState = "connected" | "needs_reconnect" | "not_connected";

export type ProviderConnection = {
  state: ProviderConnectionState;
  /** Nombre de la cuenta en el proveedor (p. ej. la cuenta de Cloudflare). */
  account: string | null;
  email: string | null;
  connected_at: string | null;
};

export type ProviderOAuthCompletion = { outcome: string; redirect: string | null };

export type CredentialProvider = {
  provider: string;
  enabled: boolean;
  /** `oauth`, `api_key`…; `null` si el servicio no lo dice. */
  kind: string | null;
  modes: string[];
  expiring_tokens: boolean;
  connection: ProviderConnection;
};

/** El resultado de una llamada: `unavailable` cuando la ventana o el borde todavía no sirven la ruta. */
export type ProviderAnswer<T> =
  | { kind: "ok"; value: T }
  | { kind: "unavailable"; code: string }
  | { kind: "failed"; status: number | null; code: string | null };

export type ProvidersTransport = {
  send(method: "GET" | "POST" | "DELETE", path: string, body?: unknown): Promise<{ status: number; body: unknown }>;
};

/** Ventana: `danil_edge_fetch`. Una ruta fuera de su lista llega como `Err` y se lee como `route_unavailable`. */
export function deskProvidersTransport(
  send: <T = unknown>(method: EdgeMethod, path: string, body?: unknown, idempotencyKey?: string) => Promise<EdgeReply<T>>,
): ProvidersTransport {
  return {
    async send(method, path, body) {
      try {
        const reply = await send(method, path, body, method === "GET" ? undefined : newIdempotencyKey());
        return { status: reply.status, body: reply.body };
      } catch (e) {
        const code = e && typeof e === "object" && typeof (e as { code?: unknown }).code === "string" ? (e as { code: string }).code : null;
        return { status: 0, body: { code: code === "invalid_request" ? "route_unavailable" : code ?? "offline" } };
      }
    },
  };
}

/** Web: la cookie de la sesión por `edgeTransport`; las escrituras mandan `Idempotency-Key` junto al CSRF de `mutation`. */
export function webProvidersTransport(transport: EdgeTransport): ProvidersTransport {
  return {
    async send(method, path, body) {
      const rel = path.replace(/^\/v1\//, "");
      try {
        const res =
          method === "GET"
            ? await transport.call(rel)
            : await transport.mutation(rel, {
                method,
                headers: withIdempotencyKey(body !== undefined ? { "Content-Type": "application/json" } : {}),
                ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
              });
        const parsed = res.status === 204 ? null : await res.json().catch(() => null);
        return { status: res.status, body: parsed };
      } catch (error) {
        if (error instanceof EdgeError) return { status: error.status, body: error.code ? { code: error.code } : null };
        return { status: 0, body: { code: "offline" } };
      }
    },
  };
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

function codeOf(body: unknown): string | null {
  if (!isObj(body)) return null;
  if (str(body.code)) return body.code as string;
  const error = body.error;
  if (isObj(error) && str(error.code)) return error.code as string;
  return str(error);
}

/** Estados que el servicio puede dar con otro nombre; uno desconocido con datos de cuenta cuenta como conectado. */
const NEEDS_RECONNECT = new Set(["needs_reconnect", "reauthorize", "expired", "revoked", "error", "invalid"]);
const NOT_CONNECTED = new Set(["not_connected", "disconnected", "none", "pending"]);

/** La `connection` de un proveedor: objeto, cadena de estado o `null`. */
export function providerConnectionOf(raw: unknown): ProviderConnection {
  const empty: ProviderConnection = { state: "not_connected", account: null, email: null, connected_at: null };
  if (raw === null || raw === undefined || raw === false) return empty;
  const status = typeof raw === "string" ? raw : isObj(raw) ? str(raw.status) ?? str(raw.state) : null;
  const o = isObj(raw) ? raw : {};
  const account = isObj(o.account) ? str(o.account.name) ?? str(o.account.id) : str(o.account_name) ?? str(o.name) ?? str(o.account);
  const base = { account, email: str(o.email) ?? (isObj(o.account) ? str(o.account.email) : null), connected_at: str(o.connected_at) ?? str(o.created_at) };
  if (status && NEEDS_RECONNECT.has(status.toLowerCase())) return { state: "needs_reconnect", ...base };
  if (status && NOT_CONNECTED.has(status.toLowerCase())) return { ...empty };
  if (isObj(raw) && o.connected === false) return { ...empty };
  return { state: "connected", ...base };
}

/** `GET /v1/credentials/providers`. Un elemento sin `provider` se descarta. */
export function credentialProvidersOf(raw: unknown): CredentialProvider[] {
  const items = isObj(raw) && Array.isArray(raw.items) ? raw.items : Array.isArray(raw) ? raw : [];
  return items.flatMap((item): CredentialProvider[] => {
    if (!isObj(item)) return [];
    const provider = str(item.provider) ?? str(item.id);
    if (!provider) return [];
    return [
      {
        provider,
        enabled: item.enabled !== false,
        kind: str(item.kind),
        modes: Array.isArray(item.modes) ? item.modes.filter((m): m is string => typeof m === "string") : [],
        expiring_tokens: item.expiring_tokens === true,
        connection: providerConnectionOf(item.connection),
      },
    ];
  });
}

/** La página de autorización de la respuesta de conectar; solo `https`. */
export function authorizeUrlOf(raw: unknown): string | null {
  if (!isObj(raw)) return null;
  for (const key of ["authorize_url", "authorization_url", "redirect_url", "url"]) {
    const value = str(raw[key]);
    if (value && /^https:\/\//i.test(value)) return value;
  }
  return null;
}

async function call<T>(transport: ProvidersTransport, method: "GET" | "POST" | "DELETE", path: string, read: (body: unknown) => T, body?: unknown): Promise<ProviderAnswer<T>> {
  const reply = await transport.send(method, path, body);
  const code = codeOf(reply.body);
  if (reply.status === 0) return code === "route_unavailable" ? { kind: "unavailable", code } : { kind: "failed", status: null, code };
  // Un borde o un servicio que todavía no tiene la ruta (regla 10).
  if (reply.status === 501 || (reply.status === 404 && (!code || code === "not_found"))) return { kind: "unavailable", code: code ?? `http_${reply.status}` };
  if (reply.status < 200 || reply.status >= 300) return { kind: "failed", status: reply.status, code };
  try {
    return { kind: "ok", value: read(reply.body) };
  } catch {
    return { kind: "failed", status: reply.status, code: "bad_response" };
  }
}

const providerPath = (provider: string) => `/v1/credentials/providers/${encodeURIComponent(provider)}/connections`;

export function listCredentialProviders(transport: ProvidersTransport) {
  return call(transport, "GET", "/v1/credentials/providers", credentialProvidersOf);
}

/** Inicia la conexión; devuelve la página de autorización que hay que abrir. */
export function connectCredentialProvider(transport: ProvidersTransport, provider: string, returnTo?: string) {
  return call(transport, "POST", providerPath(provider), (body) => {
    const url = authorizeUrlOf(body);
    if (!url) throw new Error("bad_connect");
    return url;
  }, returnTo ? { return_to: returnTo } : {});
}

export function disconnectCredentialProvider(transport: ProvidersTransport, provider: string) {
  return call(transport, "DELETE", `${providerPath(provider)}/me`, () => null);
}

export function providerOAuthCompletionOf(raw: unknown): ProviderOAuthCompletion {
  if (!isObj(raw)) throw new Error("bad_complete");
  const outcome = str(raw.outcome);
  if (!outcome) throw new Error("bad_complete");
  return { outcome, redirect: str(raw.redirect) };
}

/** Completa un flujo OAuth web (PKCE) desde el mismo origen (`/oauth/return`). */
export function completeCredentialProviderOAuth(
  transport: ProvidersTransport,
  input: { state: string; connect_code: string },
) {
  return call(transport, "POST", "/v1/credentials/oauth/complete", providerOAuthCompletionOf, input);
}
