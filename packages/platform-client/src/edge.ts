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

import { clearCsrfCache, csrfRequest, csrfToken, isReplayableBody } from "./csrf-cache.ts";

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

async function fetchCsrfToken(call: EdgeTransport["call"]): Promise<string> {
  const body = (await (await call("identity/csrf")).json().catch(() => null)) as { csrf_token?: unknown } | null;
  const token = body?.csrf_token;
  if (typeof token !== "string" || !token || token.length > 128) throw new Error("invalid_csrf");
  return token;
}

/** Pre-calienta en RAM el `X-CSRF-Token` sin fallar si `identity/csrf` no contesta aún. */
export function warmEdgeCsrf(origin: string, transport: Pick<EdgeTransport, "call">, signal?: AbortSignal): Promise<void> {
  return csrfToken(origin, { load: () => fetchCsrfToken(transport.call), signal }).then(
    () => undefined,
    () => undefined,
  );
}

/** Señal con límite de tiempo compatible con WebViews/navegadores sin `AbortSignal.timeout`/`any`. */
function withTimeout(ms: number, upstream?: AbortSignal | null): { signal: AbortSignal; clear: () => void } {
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
    const deadline = AbortSignal.timeout(ms);
    if (!upstream) return { signal: deadline, clear: () => {} };
    if (typeof AbortSignal.any === "function") return { signal: AbortSignal.any([upstream, deadline]), clear: () => {} };
  }
  const controller = new AbortController();
  const onAbort = () => controller.abort(upstream?.reason ?? new DOMException("Aborted", "AbortError"));
  if (upstream) {
    if (upstream.aborted) {
      onAbort();
      return { signal: controller.signal, clear: () => {} };
    }
    upstream.addEventListener("abort", onAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(new DOMException("The operation timed out.", "TimeoutError")), ms);
  return {
    signal: controller.signal,
    clear: () => {
      clearTimeout(timer);
      upstream?.removeEventListener("abort", onAbort);
    },
  };
}

/** Solo cookie: ni un portador ni una URL arbitraria cruzan por aquí. `path` es relativo a `/v1/`. */
export function edgeTransport(options: EdgeDeployment, request: typeof fetch = fetch): EdgeTransport {
  async function call(path: string, init: RequestInit = {}) {
    if (init.signal?.aborted) throw init.signal.reason ?? new DOMException("Aborted", "AbortError");
    const timeout = withTimeout(options.timeoutMs, init.signal);
    let response: Response;
    try {
      response = await request(`${options.origin}/v1/${path}`, {
        ...init,
        credentials: "include",
        cache: init.cache ?? "no-store",
        redirect: "error",
        signal: timeout.signal,
        headers: withHeaders(init.headers, { Accept: "application/json" }, false),
      });
    } finally {
      timeout.clear();
    }
    if (!response.ok) {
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
    return response;
  }
  async function mutation(path: string, init: RequestInit = {}) {
    return csrfRequest<Response>({
      origin: options.origin,
      load: () => fetchCsrfToken(call),
      signal: init.signal ?? undefined,
      retryable: isReplayableBody(init.body),
      send: (token) => call(path, { ...init, method: init.method ?? "POST", headers: withHeaders(init.headers, { "X-CSRF-Token": token ?? "" }, true) }),
      classify: (o) => (!o.ok && o.error instanceof EdgeError ? { status: o.error.status, code: o.error.code } : null),
    });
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
    async me(signal?: AbortSignal): Promise<EdgePerson> {
      return personOf(await (await transport.call("identity/me", signal ? { signal } : undefined)).json());
    },
    async logout(): Promise<void> {
      try {
        await transport.mutation("identity/logout", { headers: { "Idempotency-Key": crypto.randomUUID() } });
      } finally {
        clearCsrfCache(origin);
      }
    },
  };
}

/** Combina cualquier `HeadersInit` (objeto, `Headers` o pares); un `Headers` esparcido con `...` queda vacío. */
function withHeaders(from: HeadersInit | undefined, extra: Record<string, string>, override: boolean): Headers {
  const headers = new Headers(from);
  for (const [name, value] of Object.entries(extra)) if (override || !headers.has(name)) headers.set(name, value);
  return headers;
}
