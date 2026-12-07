import { batch } from "solid-js";
import {
  ENGINE_STALE_MS,
  type QueryClient,
  engineQueryKeys,
  fetchEngineQuery,
  getEngineQueryClient,
} from "../../../../engine-client/src/queries.ts";
import { isNoMachines } from "../../../../host/src/platform.ts";
import type { ModoDePermiso } from "../../../../ui/src/lib/model.ts";

type Rpc = <T>(command: string, args?: Record<string, unknown>, options?: { headers: Record<string, string> }) => Promise<T>;

export function createPermissionModesLoader(deps: {
  rpc: Rpc;
  isDisposed: () => boolean;
  agent: () => string;
  machine: () => string | null;
  workspace: () => string | null;
  session: () => string | null;
  modo: () => string;
  workspaceMode: () => string | null;
  defaultMode: string;
  options: () => { headers: Record<string, string> };
  modoInicial: (modos: ModoDePermiso[], recordado: string) => string;
  setModos: (list: ModoDePermiso[]) => void;
  setModo: (id: string) => void;
  queries?: QueryClient;
}) {
  const queries = deps.queries ?? getEngineQueryClient();
  let modesKey: string | null = null;
  let modesScheduled = false;
  const modesKeyOf = () => `${deps.agent()}\0${deps.machine() ?? ""}\0${deps.workspace() ?? ""}`;

  return function loadModes() {
    if (modesScheduled) return;
    modesScheduled = true;
    queueMicrotask(() => {
      modesScheduled = false;
      if (deps.isDisposed()) return;
      const a = deps.agent();
      if (!a || isNoMachines()) {
        modesKey = null;
        deps.setModos([]);
        return;
      }
      const workspace = deps.workspace();
      if (!workspace) return;
      const machine = deps.machine();
      const key = modesKeyOf();
      if (key === modesKey) return;
      modesKey = key;
      const routed = deps.options();
      void fetchEngineQuery(queries, {
        queryKey: engineQueryKeys.permissionModes(machine, workspace, a),
        queryFn: () => deps.rpc<ModoDePermiso[]>("list_permission_modes", { provider: a }, routed),
        staleTime: ENGINE_STALE_MS.permissionModes,
      })
        .then((lista) => {
          if (deps.isDisposed() || key !== modesKeyOf()) return;
          batch(() => {
            deps.setModos(lista);
            const puede = lista.filter((m) => !m.falta);
            // Con una tarea abierta manda el modo que dice el motor: el que la
            // lista no ofrece (p. ej. `lectura` por el techo de su encargado)
            // se enseña tal cual, no se cambia por el del workspace.
            if (!puede.some((m) => m.id === deps.modo()) && !(deps.session() && deps.modo())) {
              deps.setModo(deps.modoInicial(lista, deps.workspaceMode() ?? deps.defaultMode));
            }
          });
        })
        .catch(() => { if (deps.isDisposed() || key !== modesKeyOf()) return; modesKey = null; deps.setModos([]); });
    });
  };
}
