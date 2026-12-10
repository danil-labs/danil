/**
 * La lista de máquinas compartida: un `GET /v1/machines` por contexto en la caché de la app
 * (`queryKeys.machines`, `STALE_MS.machines`). La piden la ventana web (inventario de la flota), la facturación,
 * Cuenta › Máquinas y las pantallas de Desk; todas reciben la misma lectura en curso o la vigente.
 *
 * - `list(signal, { fresh: true })` no usa lo guardado: el inventario de la ventana, que corre cuando el estado cambió.
 * - Encender (`start`, `wake`) invalida la lista antes y después: la siguiente lectura ve el estado nuevo.
 * - `admission` y `get` pasan tal cual: un ticket es de un solo uso y nunca se comparte.
 * - Un fallo no se guarda; el aborto de quien llama solo corta su espera.
 */
import type { Machine, machinesClient } from "../../../../platform-client/src/machines.ts";
import type { MachinesAnswer } from "../../../../platform-client/src/machines-config.ts";
import { createDanilQueryClient, fetchKept, keptQueryFn, type QueryClient, queryKeys, STALE_MS } from "../../../../platform-client/src/queries.ts";

type Client = ReturnType<typeof machinesClient>;
export type MachinesQuery = Omit<Client, "list"> & {
  list(signal?: AbortSignal, options?: { fresh?: boolean }): Promise<MachinesAnswer<Machine[]>>;
  invalidate(): void;
  /** La misma llave y lectura para quien la observa (el sondeo de la ventana, `refetchInterval`). */
  pollable: { queryKey: readonly unknown[]; queryFn: () => Promise<MachinesAnswer<Machine[]>>; staleTime: number };
};

/** El aborto de quien llama corta solo su espera; la lectura sigue para los demás. */
function until<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

/** `queries`: la caché de la app (sin ella, una propia); `context`: el `X-Danil-Session` de la lista (su llave). */
export function machinesQuery(client: Client, options: { queries?: QueryClient; context?: string } = {}): MachinesQuery {
  const queries = options.queries ?? createDanilQueryClient();
  const queryKey = queryKeys.machines(options.context ?? "");
  const invalidate = () => void queries.invalidateQueries({ queryKey, exact: true, refetchType: "none" });
  const powering = <T>(run: () => Promise<T>) => {
    invalidate();
    return run().finally(invalidate);
  };
  return {
    ...client,
    list: (signal, listOptions) => until(fetchKept(queries, { queryKey, staleTime: STALE_MS.machines, fresh: listOptions?.fresh, keep: (answer) => answer.kind === "ok", queryFn: () => client.list() }), signal),
    start: (id) => powering(() => client.start(id)),
    wake: (id, opts) => powering(() => client.wake(id, opts)),
    invalidate,
    pollable: { queryKey, queryFn: keptQueryFn(() => client.list(), (answer) => answer.kind === "ok"), staleTime: STALE_MS.machines },
  };
}

/** Un cliente por contexto (`X-Danil-Session`), cada uno con su lista en la caché de la app. */
export function contextMachinesQuery(factory: (context: string) => Client, queries?: QueryClient) {
  const shared = queries ?? createDanilQueryClient();
  const found = new Map<string, MachinesQuery>();
  return (context: string): MachinesQuery => {
    let query = found.get(context);
    if (!query) { query = machinesQuery(factory(context), { queries: shared, context }); found.set(context, query); }
    return query;
  };
}
