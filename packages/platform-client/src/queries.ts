/**
 * La capa de estado de servidor del front (danil-workspace `docs/plans/2026-12-05-front-estado-y-arranque.md`):
 * `@tanstack/solid-query` v5. Un `QueryClient` por app lo crea `shell` (`createDanilQueryClient`); aquí viven las
 * llaves, el `staleTime` de cada recurso y las fábricas de lectura que usan `session`, `shell` y las features.
 *
 * - Llave = `[dominio, recurso, …alcance]`. Lo que es de la persona (`me`, el directorio de workspaces) se guarda
 *   por persona (`sub`), nunca por contexto: tres organizaciones de la misma persona son una lectura. Lo que es de
 *   una organización (preferencias, máquinas, saldo, proyectos) se guarda por organización o contexto, y solo se
 *   pide el de la organización que se está viendo.
 * - No se guardan fallos: una respuesta que no es 2xx se devuelve a quien la pidió y no queda en la caché.
 * - En curso se comparte: dos lectores de la misma llave esperan la misma petición.
 * - Una escritura invalida su dominio (`invalidateAfterWrite`); la siguiente lectura va a la red.
 *
 * Sin red: quien llama pasa el `queryFn` con su transporte (R1).
 */
import { QueryClient, type QueryKey } from "@tanstack/solid-query";

export { isCancelledError, QueryClient, type QueryKey, QueryObserver } from "@tanstack/solid-query";

/** Cuánto vale una lectura buena de cada recurso antes de volver a la red. */
export const STALE_MS = {
  /** El conjunto de sesiones y el catálogo del riel: lo que relee el sondeo de la ventana cada 30 s. */
  sessions: 30_000,
  person: 5 * 60_000,
  directory: 5 * 60_000,
  preferences: 5 * 60_000,
  balance: 30_000,
  machines: 30_000,
  projects: 30_000,
} as const;

export function createDanilQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // `edgeUntil` y cada transporte ya reintentan lo que se puede reintentar.
        retry: false,
        // El foco y la visibilidad los atiende la ventana con un solo enfriamiento (`onWindowReturn`).
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
        // Pocas llaves y pequeñas: se guardan mientras viva la página (sin temporizadores de limpieza).
        gcTime: Number.POSITIVE_INFINITY,
      },
    },
  });
}

export const queryKeys = {
  /** `GET /v1/identity/me`: la persona (`sub`), la misma en todos sus contextos. */
  me: (person: string) => ["identity", "me", person] as const,
  /** `GET /v1/workspaces`: el directorio de la persona (todas sus membresías, con su logo). */
  directory: (person: string) => ["workspaces", "list", person] as const,
  /** `GET /v1/workspaces/preferences`: por (persona, organización). */
  preferences: (person: string, organization: string) => ["workspaces", "preferences", organization, person] as const,
  /** `GET /v1/workspaces/{id}/projects` del workspace `account` en su contexto. */
  projects: (context: string, account: string) => ["workspaces", "projects", context, account] as const,
  /** `GET /v1/machines` de un contexto. */
  machines: (context: string) => ["machines", "list", context] as const,
  /** `GET /v1/credits/balance` de un contexto. */
  balance: (context: string) => ["credits", "balance", context] as const,
};

/**
 * `fresh`: quien sabe que el estado cambió (un `refresh()`, un encendido) pide otra lectura; solo comparte la que ya va
 * en curso, que TanStack Query entrega a todos. Una ventana mayor que 0 escondería un cambio real que llega justo
 * después del sondeo.
 */
export const FRESH_MS = 0;

/** Una respuesta que no es 2xx: sale de la consulta como error para no guardarse y vuelve a quien llamó tal cual. */
class Miss<R> {
  readonly reply: R;
  constructor(reply: R) { this.reply = reply; }
}

/** True cuando un observador de consulta recibe un 401 envuelto en `Miss` (p. ej. `GET /v1/machines`). */
export function isUnauthorizedQueryError(error: unknown): boolean {
  if (!(error instanceof Miss) || !error.reply || typeof error.reply !== "object") return false;
  const reply = error.reply as { kind?: unknown; status?: unknown };
  return reply.kind === "unauthorized" || reply.status === 401;
}

/**
 * Lee `queryKey` por la caché: la respuesta buena (2xx) se reutiliza `staleTime`; cualquier otra se devuelve sin
 * guardarse. `fresh` no reutiliza lo guardado (quien sabe que el estado cambió), pero sí la lectura en curso.
 */
export async function fetchReply<R extends { status: number }>(
  client: QueryClient,
  options: { queryKey: QueryKey; queryFn: () => Promise<R>; staleTime: number; fresh?: boolean },
): Promise<R> {
  try {
    return await client.fetchQuery({
      queryKey: options.queryKey,
      staleTime: options.fresh ? Math.min(FRESH_MS, options.staleTime) : options.staleTime,
      queryFn: async () => {
        const reply = await options.queryFn();
        if (reply.status < 200 || reply.status >= 300) throw new Miss(reply);
        return reply;
      },
    });
  } catch (error) {
    if (error instanceof Miss) return error.reply as R;
    throw error;
  }
}

/**
 * Como `fetchReply`, para lectores cuyo valor bueno lo decide `keep` (p. ej. `{ kind: "ok" }`): lo demás se devuelve
 * sin guardarse.
 */
/** El `queryFn` de `fetchKept` (lo que `keep` rechaza sale como `Miss`), para quien observa la misma llave. */
export const keptQueryFn = <T>(queryFn: () => Promise<T>, keep: (value: T) => boolean) => async () => {
  const value = await queryFn();
  if (!keep(value)) throw new Miss(value);
  return value;
};

export async function fetchKept<T>(
  client: QueryClient,
  options: { queryKey: QueryKey; queryFn: () => Promise<T>; staleTime: number; keep: (value: T) => boolean; fresh?: boolean },
): Promise<T> {
  try {
    return await client.fetchQuery({
      queryKey: options.queryKey,
      staleTime: options.fresh ? Math.min(FRESH_MS, options.staleTime) : options.staleTime,
      queryFn: keptQueryFn(options.queryFn, options.keep),
    });
  } catch (error) {
    if (error instanceof Miss) return error.reply as T;
    throw error;
  }
}

/** Lo guardado y vigente de `queryKey`, sin pedir nada. */
export function peekFresh<T>(client: QueryClient, queryKey: QueryKey, staleTime: number, now: () => number = Date.now): T | undefined {
  const state = client.getQueryState<T>(queryKey);
  if (!state || state.data === undefined || state.isInvalidated || now() - state.dataUpdatedAt >= staleTime) return undefined;
  return state.data;
}

/**
 * Los dominios que cambia una escritura (`path` con o sin `/v1`, con o sin query). Un ticket del relé no cambia la
 * lista de máquinas (quien enciende relee la suya, `fresh`).
 */
function domainsOfWrite(path: string): QueryKey[] {
  const route = path.replace(/^\/?(?:v1\/)?/, "").split("?")[0];
  const [domain] = route.split("/");
  if (domain === "identity") return [["identity"]];
  if (domain === "workspaces") return [["workspaces"]];
  if (domain === "credits" || domain === "billing") return [["credits"]];
  if (domain === "machines" && !/\/tickets$/.test(route)) return [["machines"]];
  return [];
}

/** Una escritura terminó: lo leído de su dominio deja de valer (la próxima lectura va a la red). */
export function invalidateAfterWrite(client: QueryClient, path: string): void {
  for (const queryKey of domainsOfWrite(path)) void client.invalidateQueries({ queryKey, refetchType: "none" });
}
