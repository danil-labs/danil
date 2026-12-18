/**
 * Las máquinas de la organización por el borde (`/v1/machines`), vistas desde Desk.
 * Usa el cliente único de máquinas (`platform-client/src/machines.ts`). Todas las llamadas al
 * borde pasan por el comando Rust `danil_edge_fetch`: el access vive en Rust y nunca
 * llega a la webview. Un 404 o un 501 llega como `not_available_yet` y la nube queda
 * «no disponible»: se oculta con gracia y se reintenta sola, guiada por
 * `GET /v1/capabilities` (Desk compilado no se recompila por cambios del servidor).
 * El canal de datos no pasa por aquí: va directo al relay con el ticket, solo a un origen exacto (`DEFAULT_RELAY_ORIGINS`).
 */
import { type Computer, type Fetch, isRetiredComputersEndpoint, listComputers, sessionProbe, startComputer, startedOf } from "../../../../platform-client/src/api.ts";
import { type CapabilityList, announces, capabilityList, mayCall } from "../../../../platform-client/src/capabilities.ts";
export { isRetiredComputersEndpoint, listComputers, sessionProbe, startComputer, startedOf };
import { machineToComputer, machinesClient, wokeOf as platformWokeOf } from "../../../../platform-client/src/machines.ts";
import type { MachinesAnswer } from "../../../../platform-client/src/machines-config.ts";

import { cancelEdgeWrites as platformCancelEdgeWrites, edgeUntil, type EdgeMethod, type EdgeReply as NativeReply, type Patience } from "../../../../platform-client/src/client.ts";
import { isNotAvailableStatus } from "../../../../platform-client/src/index.ts";
import { capabilitiesUrl } from "../../../../platform-client/src/machines.ts";
import { callEngine as defaultRpc } from "../../../../engine-client/src/client.ts";
import { machinesQuery } from "./machines-query.ts";

export const wokeOf = (answer: Parameters<typeof platformWokeOf>[0]) => platformWokeOf(answer);
export const cancelEdgeWrites = () => platformCancelEdgeWrites();

/** Solo una base para armar rutas `/v1/...`; la webview no llama a este origen (lo hace Rust). */
export const EDGE_ENDPOINT = "https://edge.danil.ai/v1";
export const CLOUD_RETRY_MS = 30_000;
// Primer reintento de una lectura transitoria; el techo conserva el sondeo existente.
export const CLOUD_RETRY_INITIAL_MS = 1_000;
type CloudRows = { state: "ready"; computers: Computer[]; renewInChannel: boolean } | { state: "unavailable" | "retrying" | "denied" };

type Invoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;
type EdgeError = { detail?: unknown; status?: unknown; retry_after_ms?: number; body?: unknown };

/** El adaptador conserva el recibo nativo; solo las escrituras necesitan reintento por intención. */
export function edgeFetch(rpc: Invoke, onProblem?: (error: unknown) => void, patience: Patience = {}): Fetch {
  // Máquinas pide GET y POST, y DELETE para cerrar un túnel (más abajo se rechaza lo demás); el tipo es el del transporte común.
  const send = <T>(method: EdgeMethod, path: string, body?: unknown, idempotencyKey?: string) =>
    rpc("danil_edge_fetch", { method, path, ...(method !== "GET" ? { body, idempotencyKey } : {}) }) as Promise<NativeReply<T>>;
  return async (input, init) => {
    const method = init?.method ?? "GET";
    if (method !== "GET" && method !== "POST" && method !== "DELETE") return { status: 400, ok: false, json: async () => ({ code: "invalid_request" }) };
    let body: unknown;
    try { body = JSON.parse(init?.body ?? "{}"); }
    catch { return { status: 400, ok: false, json: async () => ({ code: "invalid_request" }) }; }
    // Ruta y query (la página siguiente de `/v1/machines`); Rust solo deja pasar las del contrato.
    const url = new URL(input);
    const path = url.pathname + url.search;
    let reply: NativeReply;
    try {
      init?.signal?.throwIfAborted();
      reply = method === "GET" ? await send(method, path) : await edgeUntil(method, path, body, {
        // Una escritura vive como máximo hasta la siguiente reconciliación del inventario.
        retryBudgetMs: CLOUD_RETRY_MS, ...patience, idempotencyKey: init?.headers?.["Idempotency-Key"],
        ...(init?.signal ? { signal: init.signal } : {}),
      }, { send });
    } catch (raw) {
      if (init?.signal?.aborted) throw raw;
      const error = raw as EdgeError | null;
      const status = typeof error?.status === "number" ? error.status : error?.detail === "no_session" ? 401 : 503;
      reply = { status, body: error?.body ?? (typeof error?.detail === "string" ? { code: error.detail } : null), retry_after_ms: error?.retry_after_ms };
    }
    const status = typeof reply?.status === "number" ? reply.status : 503;
    const code = (reply?.body as { code?: unknown; detail?: unknown } | null)?.code ?? (reply?.body as EdgeError | null)?.detail;
    if (status === 403 && typeof code === "string") onProblem?.({ detail: code, status, body: reply.body });
    const location = typeof reply?.location === "string" ? reply.location : null;
    const retryAfter = typeof reply?.retry_after_ms === "number" ? String(Math.ceil(reply.retry_after_ms / 1000)) : null;
    return { status, ok: status < 400, headers: { get: (name: string) => {
      if (name.toLowerCase() === "location") return location;
      if (name.toLowerCase() === "retry-after") return retryAfter;
      return null;
    } }, json: async () => reply?.body ?? null };
  };
}

export function createCloudMachines(rpc: Invoke = defaultRpc, onProblem?: (error: unknown) => void, endpoint = EDGE_ENDPOINT) {
  const edgeRequest = edgeFetch(rpc, onProblem);
  const client = machinesQuery(machinesClient({ endpoint, fetch: edgeRequest }));
  /**
   * Lo que el borde anuncia, con la lectura común de Desk y la web (`platform-client/src/capabilities.ts`):
   * `denied` sin acceso; `null` sin catálogo (404/501); `undefined` un fallo transitorio
   * (otro status, red o un cuerpo que no es una lista).
   */
  async function capabilities(): Promise<CapabilityList | null | undefined | "denied"> {
    try {
      const response = await edgeRequest(capabilitiesUrl(endpoint));
      if (response.status === 401 || response.status === 403) return "denied";
      if (isNotAvailableStatus(response.status)) return null;
      if (response.status !== 200) return undefined;
      return capabilityList(await response.json()) ?? undefined;
    } catch {
      return undefined;
    }
  }
  return {
    client,
    capabilities,
    /** Solo la ausencia explícita de la capacidad o de la ruta oculta la nube. */
    async rows(): Promise<CloudRows> {
      const caps = await capabilities();
      if (caps === "denied") return { state: "denied" };
      if (caps === undefined) return { state: "retrying" };
      if (!mayCall(caps, "machines")) return { state: "unavailable" };
      // El inventario de la ventana corre cuando el estado cambió: nunca reutiliza la lista compartida.
      const answer: MachinesAnswer<unknown> = await client.list(undefined, { fresh: true });
      if (answer.kind === "ok") return { state: "ready", computers: (answer.value as Parameters<typeof machineToComputer>[0][]).map(machineToComputer), renewInChannel: announces(caps, "machines.session.renew") };
      if (answer.kind === "unavailable") return { state: "unavailable" };
      if (answer.kind === "unauthorized" || answer.kind === "license" || answer.kind === "no_account") return { state: "denied" };
      return { state: "retrying" };
    },
  };
}
