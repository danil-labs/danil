import { type EdgeMethod, type EdgeReply, type EdgeRefusal, edgeUntil } from "./client.ts";
import { EdgeError } from "./edge.ts";

type Transport = { call(path: string, init?: RequestInit): Promise<Response>; mutation(path: string, init?: RequestInit): Promise<Response> };

/** Un workspace recién creado o listado: solo lo que la bienvenida después de pagar necesita. */
export type PlanWorkspace = { id: string; name?: string; org?: string; engine_workspace_id?: string | null };

/** Lo que tolera cada llamada antes de rendirse; la persona ve el error y puede reintentar. */
const PATIENCE_MS = 20_000;
const MISSING = new Set([404, 501]);
const statusOf = (error: unknown) => (error as Partial<EdgeRefusal> | null)?.status;

/**
 * El transporte de cookie de la web (`edgeTransport`) como `send` de `edgeUntil`: así los reintentos, la espera de
 * `Retry-After` y la llave de idempotencia son los de siempre (regla 10), no unos hechos a mano aquí. Un `EdgeError`
 * vuelve a ser una respuesta con su status; la red caída es `unavailable`, que `edgeUntil` reintenta.
 */
function sendVia(transport: Transport) {
  return async <T>(method: EdgeMethod, path: string, body?: unknown, key?: string): Promise<EdgeReply<T>> => {
    const relative = path.replace(/^\/v1\//, "");
    const init: RequestInit = {
      method,
      headers: { "Content-Type": "application/json", ...(key ? { "Idempotency-Key": key } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    };
    try {
      const response = await (method === "GET" ? transport.call(relative, { method }) : transport.mutation(relative, init));
      return { status: response.status, body: (await response.json().catch(() => null)) as T };
    } catch (error) {
      if (error instanceof EdgeError) {
        // 404/501: la ruta aún no existe. Se rinde ya (un rechazo que `edgeUntil` no reintenta), sin agotar la paciencia.
        if (MISSING.has(error.status)) throw { detail: error.code ?? `http_${error.status}`, status: error.status, body: { code: error.code } } satisfies EdgeRefusal;
        const retry = Number(error.retryAfter);
        return { status: error.status, body: { code: error.code } as T, ...(Number.isFinite(retry) && retry >= 0 ? { retry_after_ms: retry * 1000 } : {}) };
      }
      // Solo se corta lo que cortó quien llama; el plazo propio del transporte (TimeoutError) es la red, y se reintenta.
      if (error instanceof DOMException && error.name === "AbortError") throw error;
      throw { detail: "unavailable" };
    }
  };
}

/**
 * Lo que la bienvenida después de pagar (`features/onboarding/PlanWelcome`) le pide al borde, sobre la organización
 * que ya está seleccionada en la sesión:
 * - `POST /v1/identity/organizations/{org}/name`: el nombre real de una organización Team, que se compró sin nombre
 *   (treasury la reserva con uno provisional).
 * - `GET /v1/workspaces` y `POST /v1/workspaces` (`placement: organization_machine`): «Crea tu primer workspace».
 *
 * Solo una ruta que todavía no existe (404/501) se trata como «aún no»; un 503 o la red se reintentan con
 * `edgeUntil` y, agotada la paciencia, el fallo llega a la pantalla para que lo muestre y deje reintentar.
 */
export function planOnboarding(transport: Transport) {
  const send = sendVia(transport);
  const until = <T>(method: EdgeMethod, path: string, body: unknown, key?: string) =>
    edgeUntil<T>(method, path, body, { idempotencyKey: key, retryBudgetMs: PATIENCE_MS }, { send });
  return {
    /** `null` si la ruta todavía no está en el borde: la organización queda con su nombre provisional. */
    async renameOrganization(organizationId: string, name: string, key: string): Promise<{ id: string; name: string } | null> {
      let reply: EdgeReply<{ organization?: { id?: unknown; name?: unknown } }>;
      try { reply = await until("POST", `/v1/identity/organizations/${encodeURIComponent(organizationId)}/name`, { name }, key); }
      catch (error) { if (MISSING.has(statusOf(error) ?? 0)) return null; throw error; }
      const organization = reply.body?.organization;
      if (typeof organization?.id !== "string" || typeof organization.name !== "string") throw new Error("organization_rename_invalid_response");
      return { id: organization.id, name: organization.name };
    },
    /** `null` si todavía no se puede leer: la ruta no existe, o la organización recién comprada aún sin membresía (403). */
    async workspaces(): Promise<PlanWorkspace[] | null> {
      let reply: EdgeReply<{ items?: unknown; workspaces?: unknown }>;
      try { reply = await until("GET", "/v1/workspaces", undefined); }
      catch (error) { const status = statusOf(error) ?? 0; if (MISSING.has(status) || status === 403) return null; throw error; }
      const body = reply.body;
      const items = Array.isArray(body?.items) ? body.items : Array.isArray(body?.workspaces) ? body.workspaces : [];
      return items.filter((item): item is PlanWorkspace => !!item && typeof (item as PlanWorkspace).id === "string");
    },
    /** Un rechazo llega como `EdgeRefusal` (`detail` = el `code`, p. ej. `workspace_limit`). */
    async createWorkspace(name: string, key: string): Promise<PlanWorkspace> {
      const reply = await until<PlanWorkspace>("POST", "/v1/workspaces", { name, placement: { kind: "organization_machine" } }, key);
      if (typeof reply.body?.id !== "string") throw new Error("workspace_create_invalid_response");
      return reply.body;
    },
  };
}
