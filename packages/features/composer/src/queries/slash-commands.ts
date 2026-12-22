import {
  ENGINE_STALE_MS,
  type QueryClient,
  engineQueryKeys,
  fetchEngineQuery,
  getEngineQueryClient,
} from "../../../../engine-client/src/queries.ts";
import { isNoMachines } from "../../../../host/src/platform.ts";
import type { CliCommand, Skill, SlashMenu } from "../../../../ui/src/lib/skills.ts";

type Rpc = <T>(command: string, args?: Record<string, unknown>, options?: { headers: Record<string, string> }) => Promise<T>;

/**
 * El menú de `/` (`list_slash_menu`) se pide cuando alguien lo va a usar: la primera vez que la persona toca o
 * escribe en un composer, o cuando se abre una tarea (sus mensajes pintan los chips de `/comando`) —`wantCommands`—.
 * Desde entonces se relee como antes al cambiar de agente, máquina o workspace. Antes de eso, los avisos que lo
 * refrescaban (uso, fuentes) no salen a la red.
 */
export function createSlashCommandsLoader(deps: {
  rpc: Rpc;
  isDisposed: () => boolean;
  revision: () => number;
  agent: () => string;
  machine: () => string | null;
  workspace: () => string | null;
  options: () => { headers: Record<string, string> };
  setCliCommands: (commands: CliCommand[]) => void;
  setSkills: (skills: Skill[]) => void;
  setSideCommand: (command: string | null) => void;
  queries?: QueryClient;
}) {
  const queries = deps.queries ?? getEngineQueryClient();
  let wanted = false;
  let loadedKey: string | null = null;
  const keyOf = (a: string) => `${a}\0${deps.machine() ?? ""}\0${deps.workspace() ?? ""}`;

  const load = (a: string, fresh = false) => {
    if (deps.isDisposed()) return;
    if (!a || isNoMachines()) {
      loadedKey = null;
      deps.setCliCommands([]);
      deps.setSkills([]);
      deps.setSideCommand(null);
      return;
    }
    loadedKey = keyOf(a);
    const revision = deps.revision();
    const machine = deps.machine();
    const workspace = deps.workspace();
    const routed = deps.options();
    const put = (menu: SlashMenu) => {
      if (a !== deps.agent() || deps.isDisposed() || revision !== deps.revision()) return;
      deps.setCliCommands(menu.commands);
      deps.setSkills(menu.skills);
      deps.setSideCommand(menu.side_question ?? null);
    };
    void fetchEngineQuery(queries, {
      queryKey: engineQueryKeys.slashMenu(machine, workspace, a),
      queryFn: () => deps.rpc<SlashMenu>("list_slash_menu", { provider: a }, routed),
      staleTime: ENGINE_STALE_MS.slashMenu,
      fresh,
    })
      .then(put)
      .catch(() => { loadedKey = null; put({ commands: [], skills: [] }); });
  };

  const refreshIfWanted = (a: string, fresh = false) => { if (wanted) load(a, fresh); };
  const want = () => {
    wanted = true;
    if (loadedKey !== keyOf(deps.agent())) load(deps.agent());
  };

  return { isWanted: () => wanted, load, refreshIfWanted, want };
}
