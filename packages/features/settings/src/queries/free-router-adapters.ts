/** El motor que usa el cliente del Free router de plataforma en la ventana, y el borde de Desk (Rust). */
import { edgeFetch } from "../../../../platform-client/src/client.ts";
import { callEngine, type InvokeOptions } from "../../../../engine-client/src/client.ts";
import type { EdgeSend, EngineCall } from "./free-router-platform.ts";

/** Las órdenes RPC1 del pase y la lista de workspaces, cada una por su nombre, al motor (`options` lleva su ámbito). */
export function freeRouterEngine(options?: InvokeOptions): EngineCall {
  const orders: Record<string, (args: Record<string, unknown>) => Promise<unknown>> = {
    set_free_router_union: (args) => callEngine("set_free_router_union", args, options),
    free_router_binding: (args) => callEngine("free_router_binding", args, options),
    prove_free_router_binding: (args) => callEngine("prove_free_router_binding", args, options),
    set_free_router_grant: (args) => callEngine("set_free_router_grant", args, options),
    clear_free_router_grant: (args) => callEngine("clear_free_router_grant", args, options),
    release_free_router_owner: (args) => callEngine("release_free_router_owner", args, options),
    list_workspaces: () => callEngine("list_workspaces", undefined, options),
  };
  return (command, args) => orders[command]?.(args) ?? Promise.reject("free_router.invalid_request");
}

/** Desk: `danil_edge_fetch` pone el Bearer en Rust y el contexto (`X-Danil-Session`) resuelto para la cuenta. */
export function createFreeRouterDeskEdge(
  contextFor?: (path: string) => string | undefined,
  send: typeof edgeFetch = edgeFetch,
): EdgeSend {
  return async (method, path, body, key) => {
    const reply = await send(method, path, body, key, contextFor?.(path));
    return { status: reply.status, body: reply.body, ...(reply.retry_after_ms === undefined ? {} : { retryAfterMs: reply.retry_after_ms }) };
  };
}

export const freeRouterDeskEdge: EdgeSend = createFreeRouterDeskEdge();
