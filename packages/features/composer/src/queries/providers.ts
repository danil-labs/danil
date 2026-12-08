import {
  ENGINE_STALE_MS,
  type QueryClient,
  engineQueryKeys,
  fetchEngineQuery,
  getEngineQueryClient,
} from "../../../../engine-client/src/queries.ts";
import { isNoMachines } from "../../../../host/src/platform.ts";
import type { Agent } from "../../../../ui/src/lib/model.ts";

type Rpc = <T>(command: string, args?: Record<string, unknown>, options?: { headers: Record<string, string> }) => Promise<T>;

/** Loads the installed providers list via the shared engine query cache, falling back to workspace routing. */
export function createProvidersLoader(deps: {
  rpc: Rpc;
  withLastAnswer?: <T>(machine: string | null, key: string, read: () => Promise<T>, scope?: string | null) => Promise<T>;
  peekLastAnswer?: <T>(machine: string | null, key: string, scope?: string | null) => T | undefined;
  isDisposed: () => boolean;
  revision: () => number;
  syncScope: () => boolean;
  workspace: () => string | null;
  options: () => { headers: Record<string, string> };
  setAgents: (rows: Agent[]) => void;
  queries?: QueryClient;
}) {
  const queries = deps.queries ?? getEngineQueryClient();
  let inFlight: { revision: number; promise: Promise<void> } | null = null;

  function clear() {
    inFlight = null;
  }

  function refresh(fresh = false): Promise<void> {
    if (deps.isDisposed()) return Promise.resolve();
    deps.syncScope();
    if (isNoMachines()) {
      deps.setAgents([]);
      return Promise.resolve();
    }
    const revision = deps.revision();
    if (inFlight && inFlight.revision === revision) return inFlight.promise;
    const workspace = deps.workspace();
    const routed = deps.options();
    const machine = routed.headers["x-terminus-machine"] ?? null;
    const cached = deps.peekLastAnswer?.<Agent[]>(machine, "list_providers", workspace);
    if (Array.isArray(cached) && cached.length > 0) deps.setAgents(cached);
    const entry = { revision, promise: Promise.resolve() };
    const promise = (async () => {
      try {
        try {
          const load = () => fetchEngineQuery(queries, {
            queryKey: engineQueryKeys.providers(machine, workspace),
            queryFn: () => deps.rpc<Agent[]>("list_providers", {}, routed),
            staleTime: ENGINE_STALE_MS.providers,
            fresh,
          });
          const rows = deps.withLastAnswer
            ? await deps.withLastAnswer(machine, "list_providers", load, workspace)
            : await load();
          if (!deps.isDisposed() && revision === deps.revision()) deps.setAgents(rows);
          return;
        } catch {
          if (deps.isDisposed() || revision !== deps.revision() || !machine) return;
        }
        try {
          const headers: Record<string, string> = workspace ? { "x-terminus-workspace": workspace } : {};
          const rows = await fetchEngineQuery(queries, {
            queryKey: engineQueryKeys.providers(null, workspace),
            queryFn: () => deps.rpc<Agent[]>("list_providers", {}, { headers }),
            staleTime: ENGINE_STALE_MS.providers,
            fresh,
          });
          if (!deps.isDisposed() && revision === deps.revision()) deps.setAgents(rows);
        } catch { /* A transient provider probe keeps the last known installation list. */ }
      } finally {
        if (inFlight === entry) inFlight = null;
      }
    })();
    entry.promise = promise;
    inFlight = entry;
    return promise;
  }

  return { clear, refresh };
}
