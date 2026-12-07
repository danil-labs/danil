import { ENGINE_STALE_MS, engineQueryKeys, fetchEngineQuery, getEngineQueryClient } from "./queries.ts";

/**
 * Adaptador compatible para los callers que aún pasan por `sharedRead(agentsReadKey(...))`:
 * delega las claves de `list_agents` en `fetchEngineQuery` sobre el `QueryClient` compartido
 * para evitar cachés duplicadas mientras se migran los últimos callers.
 */
const inFlight = new Map<string, Promise<unknown>>();
const AGENTS_PREFIX = "list_agents\u0000";

export function sharedRead<T>(key: string, read: () => Promise<T>): Promise<T> {
  if (key.startsWith(AGENTS_PREFIX)) {
    const rest = key.slice(AGENTS_PREFIX.length);
    const sep = rest.indexOf("\u0000");
    const project = sep === -1 ? rest : rest.slice(0, sep);
    const machine = sep === -1 ? "" : rest.slice(sep + 1);
    return fetchEngineQuery(getEngineQueryClient(), {
      queryKey: engineQueryKeys.agents(machine || null, project),
      queryFn: read,
      staleTime: ENGINE_STALE_MS.agents,
    });
  }
  let shared = inFlight.get(key) as Promise<T> | undefined;
  if (!shared) {
    const started = read();
    shared = started;
    inFlight.set(key, started);
    void started.then(() => inFlight.delete(key), () => inFlight.delete(key));
  }
  return shared.then((value) => (typeof structuredClone === "function" ? structuredClone(value) : value));
}

/** La clave de `list_agents`: proyecto y máquina (sin máquina, la de la ventana). */
export const agentsReadKey = (project: string, machine?: string | null) => `${AGENTS_PREFIX}${project}\u0000${machine ?? ""}`;
