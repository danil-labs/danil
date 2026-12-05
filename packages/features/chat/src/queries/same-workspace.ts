import { batch } from "solid-js";
import { displayWorkspaceSnapshot } from "../../../../engine-client/src/client.ts";
import { isNoMachines } from "../../../../host/src/platform.ts";
import { aplicarLenguaDeWorkspace } from "../../../../ui/src/lib/i18n";
import { aplicarTemaDeTerminal } from "../model/terminal-themes";
import type { ComposerPort, Startup, WorkspaceContextPort } from "./types.ts";

type Kind = "refresh" | "none";
type Startupish = Parameters<WorkspaceContextPort["reapply"]>[0];
export type SameWorkspaceDeps = {
  composer: Pick<ComposerPort, "refreshSurfaces">;
  grupos: () => string[];
  recargarMaterial: () => Promise<void>;
  reconcileActiveTurns: () => Promise<unknown>;
  refetchMachines: () => Promise<unknown>;
  refreshSessions: (proyectos: string[]) => Promise<void>;
  workspaceContext: WorkspaceContextPort;
};

/**
 * El mismo workspace leído otra vez (`refresh`/`none` de `classifyApply`): una
 * máquina que vuelve, un relay que rebota, la lista ligera que confirma el
 * arranque. No es una mudanza: no se cierra la tarea, no se vacía el borrador
 * ni el riel, no se reinicia la vista ni aparece el esqueleto. Se relee lo que
 * pudo cambiar y se fusiona con lo que hay. Una sola relectura a la vez; lo que
 * llega mientras corre se junta en una más.
 */
export function createSameWorkspace(deps: SameWorkspaceDeps) {
  // La lengua y el tema que se dejaron puestos: releer solo los toca si cambiaron.
  let lengua: string | null | undefined;
  let tema: string | null | undefined;
  function ponerLenguaYTema(activo: { lengua?: string | null; terminal_theme?: string | null } | undefined, forzar = false) {
    const nextLengua = activo?.lengua ?? null, nextTema = activo?.terminal_theme ?? null;
    if (forzar || nextLengua !== lengua) { lengua = nextLengua; aplicarLenguaDeWorkspace(nextLengua); }
    if (forzar || nextTema !== tema) { tema = nextTema; aplicarTemaDeTerminal(nextTema); }
  }

  let corriendo: Promise<void> | null = null;
  let pendiente: Kind | null = null;
  async function unaVez(kind: Kind) {
    const generation = deps.workspaceContext.generation();
    if (isNoMachines()) return;
    const material = deps.recargarMaterial();
    if (kind === "refresh") {
      void deps.refetchMachines();
      void deps.composer.refreshSurfaces(false);
      await Promise.all([material, deps.refreshSessions(deps.grupos()).catch(() => undefined)]);
    } else await material;
    if (generation !== deps.workspaceContext.generation() || isNoMachines()) return;
    await deps.reconcileActiveTurns();
  }
  function releer(kind: Kind): Promise<void> {
    if (corriendo) {
      if (pendiente !== "refresh") pendiente = kind;
      return corriendo;
    }
    const corrida = (async () => {
      let siguiente: Kind | null = kind;
      while (siguiente) {
        pendiente = null;
        await unaVez(siguiente);
        siguiente = pendiente;
      }
    })().finally(() => { if (corriendo === corrida) corriendo = null; });
    corriendo = corrida;
    return corrida;
  }

  /** Aplica `a` (con su `startup` ya clasificado como el mismo workspace) sin mudar. */
  function reaplicar(a: Startup, startup: Startupish, kind: Kind): Promise<void> {
    const activo = a.workspaces.find((w) => w.id === a.active);
    batch(() => {
      displayWorkspaceSnapshot(a);
      deps.workspaceContext.activate(deps.workspaceContext.reapply(startup));
      ponerLenguaYTema(activo);
      deps.workspaceContext.modeChanged(a.active, activo?.default_permission_mode ?? null);
    });
    return releer(kind);
  }
  /** Una mudanza: lo pendiente del workspace anterior ya no cuenta, y lengua y tema se ponen siempre. */
  function mudanza(activo: { lengua?: string | null; terminal_theme?: string | null } | undefined) {
    pendiente = null;
    ponerLenguaYTema(activo, true);
  }
  return { reaplicar, mudanza };
}
