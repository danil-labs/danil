/**
 * Dominio identity: llamadas a `/v1/identity/*` (me, organizations, selección
 * de organización, sessions, contexts) y sus tipos.
 */
import {
  cancelEdgeWrites,
  edgeFetch,
  edgeUntil,
  type EdgeMethod,
  type EdgeReply,
  type Patience,
} from "./client.ts";
import { CAPABILITIES_PATH } from "./machines.ts";
import { newIdempotencyKey } from "./idempotency.ts";

import type { Me, SelectOrganizationResponse } from "./generated/types.ts";

/**
 * Las respuestas del dominio salen del OpenAPI vendorizado (`contract/openapi.json`, R2 y R7), que ya declara
 * `Me.workspace` como id, `next_cursor` de la lista y `organization`/`workspace` en la respuesta de `select`.
 */
export type { Me } from "./generated/types.ts";

const bodyOf = <T>(method: EdgeMethod, path: string, body?: unknown, p?: Patience) =>
  edgeUntil<T>(method, path, body, p).then((r) => r.body);

export const me = (p?: Patience) => bodyOf<Me>("GET", "/v1/identity/me", undefined, p);

export const selectOrganization = (organizationId: string, p?: Patience) => {
  cancelEdgeWrites();
  return bodyOf<SelectOrganizationResponse>(
    "POST",
    "/v1/identity/organizations/select",
    { organization_id: organizationId },
    p,
  );
};

/** Llamada directa a `/v1/identity/me` usando el transporte de borde. */
export function fetchIdentityMe<T = Me>(
  transport = edgeFetch,
): Promise<EdgeReply<T>> {
  return transport<T>("GET", "/v1/identity/me");
}

/** Consulta `/v1/identity/me` dentro de un contexto de sesión. */
export function sendIdentityMe<R>(
  send: (context: string, method: string, path: string, ...rest: never[]) => Promise<R>,
  context: string,
): Promise<R> {
  return send(context, "GET", "/v1/identity/me");
}

/** Selecciona organización dentro de un contexto de sesión. */
export function selectOrganizationWithContext<R>(
  send: (context: string, method: string, path: string, body?: { organization_id: string }) => Promise<R>,
  context: string,
  organizationId: string,
): Promise<R> {
  return send(context, "POST", "/v1/identity/organizations/select", {
    organization_id: organizationId,
  });
}

/** Comprueba soporte llamando a `/v1/identity/me` vía Tauri invoke. */
export function probeIdentityMe(
  invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>,
  context: string,
): Promise<unknown> {
  return invoke("danil_edge_fetch", { method: "GET", path: "/v1/identity/me", context });
}

type Reply = { status: number; body: unknown; retry_after_ms?: number };
type EdgeFetchFn = (
  method: "GET" | "POST",
  path: string,
  body?: unknown,
  idempotencyKey?: string,
) => Promise<Reply>;

/** Obtiene la lista de organizaciones sobre edgeFetch. */
export function fetchEdgeOrganizations(fetchFn: EdgeFetchFn): Promise<Reply> {
  return fetchFn("GET", "/v1/identity/organizations");
}

/** Selecciona organización sobre edgeFetch. */
export function selectEdgeOrganization(
  fetchFn: EdgeFetchFn,
  id: string,
  key?: string,
): Promise<Reply> {
  return fetchFn("POST", "/v1/identity/organizations/select", { organization_id: id }, key);
}

/** Consulta `/v1/identity/sessions/catalog` en el gestor de sesiones web. */
export function fetchSessionsCatalog(
  sessions: { handle: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> },
): Promise<{ status: number; body?: unknown }> {
  return sessions.handle("danil_edge_fetch", {
    method: "GET",
    path: "/v1/identity/sessions/catalog",
  }) as Promise<{ status: number; body?: unknown }>;
}

/** Rutas de sesión que no pertenecen a una organización específica. */
export const SESSION_ROUTES = new Set([
  "/v1/identity/sessions",
  "/v1/identity/sessions/catalog",
  "/v1/identity/contexts",
  CAPABILITIES_PATH,
]);

/** Las lecturas de la sesión web que se comparten en una carga: la persona de cada contexto y el catálogo del riel. */
export const SHARED_SESSION_READS = new Set(["/v1/identity/me", "/v1/identity/sessions/catalog"]);

/** La bienvenida de la primera vez, una por persona (`welcome_seen_at` en `me`). */
export const WELCOME_PATH = "/v1/identity/me/welcome";

/** `POST /v1/identity/me/welcome`: una llamada, sin reintentos; un 404/501 (ruta aún sin desplegar) lo maneja quien llama. */
export async function postWelcomeSeen(transport = edgeFetch, key: string = newIdempotencyKey()): Promise<EdgeReply<unknown>> {
  const reply = await transport<unknown>("POST", WELCOME_PATH, undefined, key);
  if (reply.status < 200 || reply.status >= 300) throw { detail: `http_${reply.status}`, status: reply.status, body: reply.body };
  return reply;
}
