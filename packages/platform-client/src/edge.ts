/**
 * El borde `/v1` desde un navegador, igual para la web y el teléfono en la web: la sesión es
 * la cookie HttpOnly del borde (`credentials: "include"`), nunca un token en JS; cada escritura
 * pide antes su `X-CSRF-Token` a `identity/csrf`. Es el `MachinesTransport` de `machinesClient`.
 *
 * - Un fallo es `EdgeError` con `status`, `Retry-After`, `code` del problem+json y `request_id`.
 * - La persona (`identity/me`) se lee tolerante (regla 10): solo `id` es obligatorio; lo demás es
 *   opcional y los campos nuevos se ignoran, para que el servidor crezca sin recompilar.
 *
 * Sin APIs del DOM más allá de `fetch`, `AbortSignal` y `crypto.randomUUID`.
 */

import { embedLogout, getEmbedAccessToken, isEmbedHost, refreshEmbedToken } from "./embed-auth.ts";

export type EdgeDeployment = { origin: string; timeoutMs: number };

export class EdgeError extends Error {
  readonly status: number;
  readonly retryAfter: string | null;
  readonly code: string | null;
  readonly requestId: string | null;
  constructor(status: number, retryAfter: string | null, code: string | null = null, requestId: string | null = null) {
    super(`Edge HTTP ${status}`);
    this.status = status;
    this.retryAfter = retryAfter;
    this.code = code;
    this.requestId = requestId;
  }
}

export type EdgeTransport = {
  call(path: string, init?: RequestInit): Promise<Response>;
  mutation(path: string, init?: RequestInit): Promise<Response>;
};

/** Cookie HttpOnly en la web normal; `desk_bearer` en RAM exclusivamente en `embed.danil.ai`. `path` es relativo a `/v1/`. */
export function edgeTransport(options: EdgeDeployment, request: typeof fetch = fetch): EdgeTransport {
  async function sendOnce(path: string, init: RequestInit, embedToken: string | null) {
    init.signal?.throwIfAborted();
    const deadline = AbortSignal.timeout(options.timeoutMs);
    const headers = withHeaders(init.headers, { Accept: "application/json" }, false);
    if (embedToken) headers.set("Authorization", `Bearer ${embedToken}`);
    return request(`${options.origin}/v1/${path}`, {
      ...init,
      credentials: embedToken ? "omit" : "include",
      cache: init.cache ?? "no-store",
      redirect: "error",
      signal: init.signal ? AbortSignal.any([init.signal, deadline]) : deadline,
      headers,
    });
  }
  async function throwEdgeError(response: Response): Promise<never> {
    const problem =
      response.headers.get("content-type")?.split(";")[0] === "application/problem+json"
        ? ((await response.json().catch(() => null)) as { code?: unknown; request_id?: unknown } | null)
        : null;
    if (!response.bodyUsed) await response.body?.cancel();
    throw new EdgeError(
      response.status,
      response.headers.get("retry-after"),
      typeof problem?.code === "string" ? problem.code : null,
      response.headers.get("x-request-id") ?? (typeof problem?.request_id === "string" ? problem.request_id : null),
    );
  }
  async function call(path: string, init: RequestInit = {}) {
    if (isEmbedHost()) {
      const token = getEmbedAccessToken();
      if (!token) throw new EdgeError(401, null, "not_authenticated", null);
      let response = await sendOnce(path, init, token);
      if (response.status === 401) {
        const refreshed = await refreshEmbedToken(options.origin, request);
        if (refreshed && refreshed !== token) {
          if (!response.bodyUsed) await response.body?.cancel();
          response = await sendOnce(path, init, refreshed);
        }
      }
      if (!response.ok) return throwEdgeError(response);
      return response;
    }
    const response = await sendOnce(path, init, null);
    if (!response.ok) return throwEdgeError(response);
    return response;
  }
  async function mutation(path: string, init: RequestInit = {}) {
    if (isEmbedHost()) {
      if (path === "identity/logout") {
        await embedLogout(options.origin, request);
        return new Response(null, { status: 204 });
      }
      return call(path, { ...init, method: init.method ?? "POST" });
    }
    const body = (await (await call("identity/csrf", { signal: init.signal })).json().catch(() => null)) as { csrf_token?: unknown } | null;
    const token = body?.csrf_token;
    if (typeof token !== "string" || !token || token.length > 128) throw new Error("invalid_csrf");
    return call(path, { ...init, method: init.method ?? "POST", headers: withHeaders(init.headers, { "X-CSRF-Token": token }, true) });
  }
  return { call, mutation };
}

/** La persona según `GET /v1/identity/me`. */
export type EdgePerson = {
  id: string;
  name: string | null;
  email: string | null;
  /** El workspace activo de la sesión; `null` si falta elegirlo. */
  workspace: string | null;
  organizations: { id: string; name: string }[];
};

const text = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

export function personOf(body: unknown): EdgePerson {
  const r = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const id = text(r.id);
  if (!id) throw new Error("invalid_identity");
  const organizations = (Array.isArray(r.organizations) ? r.organizations : []).flatMap((raw) => {
    const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const oid = text(o.id);
    return oid ? [{ id: oid, name: text(o.name) ?? oid }] : [];
  });
  return { id, name: text(r.name), email: text(r.email), workspace: text(r.workspace), organizations };
}

/** Entrar, la persona y salir, contra `identity` por el borde. */
export function edgeIdentity(transport: EdgeTransport, origin: string) {
  return {
    /** La entrada de identity (WorkOS); `returnTo` debe ser una de sus vueltas exactas (`WEB_RETURN_URLS`). */
    loginUrl(returnTo: string, organizationId?: string, prompt?: "select_account", mode?: "add") {
      const url = new URL(`${origin}/v1/identity/login`);
      url.searchParams.set("return_to", returnTo);
      // La última organización usada evita el selector de organización de AuthKit. Solo un id de
      // organización: la personal no vive en WorkOS y no se manda.
      if (organizationId) url.searchParams.set("organization_id", organizationId);
      if (prompt) url.searchParams.set("prompt", prompt);
      if (mode === "add") url.searchParams.set("mode", "add");
      return url.href;
    },
    async me(): Promise<EdgePerson> {
      return personOf(await (await transport.call("identity/me")).json());
    },
    async logout(): Promise<void> {
      await transport.mutation("identity/logout", { headers: { "Idempotency-Key": crypto.randomUUID() } });
    },
  };
}

/** Combina cualquier `HeadersInit` (objeto, `Headers` o pares); un `Headers` esparcido con `...` queda vacío. */
function withHeaders(from: HeadersInit | undefined, extra: Record<string, string>, override: boolean): Headers {
  const headers = new Headers(from);
  for (const [name, value] of Object.entries(extra)) if (override || !headers.has(name)) headers.set(name, value);
  return headers;
}
