import { batch, createEffect, createSignal, onCleanup, type Accessor, type Setter } from "solid-js";
import { callShellEngine } from "../../../session/src/shell-queries.ts";
import { type Project } from "../../../ui/src/lib/model.ts";
import { readShellCache, shellCacheWriter } from "../../../session/src/shellCache";
import { createWorkspaces } from "../../../features/settings/src/queries/workspaces-store";
import { type SessionRow } from "../../../features/projects/src/screens/Sessions";
import type { SearchFilter } from "../shell/GlobalSearch";
import type { Frase } from "../../../ui/src/lib/prose";

export type SpacesStateDeps = {
  bloqueo: Accessor<Frase | null>;
  projectCatalog: { fromCache: (projects: Project[]) => void };
  projectList: Accessor<Project[]>;
  sesiones: Accessor<Record<string, SessionRow[]>>;
  setSesiones: Setter<Record<string, SessionRow[]>>;
  workspaceActivo: Accessor<string | null>;
};

export function createSpacesState(deps: SpacesStateDeps) {
  const { bloqueo, projectCatalog, projectList, sesiones, setSesiones, workspaceActivo } = deps;

  const [aviso, setAviso] = createSignal<{ texto: string; boton?: string; ir?: () => void } | null>(null);
  const workspacesDeLaFranja = createWorkspaces();
  const workspaceActual = () => workspacesDeLaFranja.actual();
  const shellCache = readShellCache();
  const [enCache, setEnCache] = createSignal(shellCache !== null);
  if (shellCache) {
    batch(() => {
      projectCatalog.fromCache(shellCache.projects);
      setSesiones(shellCache.sessions);
    });
  }
  const guardarCache = shellCacheWriter();
  createEffect(() => {
    const workspace = workspaceActivo();
    const snapshot = { workspace, projects: projectList(), sessions: sesiones() };
    if (enCache() || bloqueo() || !workspace) return;
    const carpetas = ["", ...snapshot.projects.map((p) => p.id)];
    const leidas = Object.keys(snapshot.sessions);
    if (leidas.length !== carpetas.length || !carpetas.every((c) => c in snapshot.sessions)) {
      guardarCache.cancel();
      return;
    }
    guardarCache.save({ ...snapshot, workspace });
  });
  window.addEventListener("pagehide", guardarCache.flush);
  onCleanup(() => {
    window.removeEventListener("pagehide", guardarCache.flush);
    // Se escribe al desmontar, no después: al cerrar sesión, lo tardío volvería tras el borrado.
    guardarCache.flush();
  });
  const pintadoDesde = new Set<string>();
  createEffect(() => {
    const source = enCache() ? "cache" : "engine";
    if (pintadoDesde.has(source) || !Object.values(sesiones()).some((filas) => filas.length > 0)) return;
    pintadoDesde.add(source);
    requestAnimationFrame(() =>
      void callShellEngine("window_painted", { at: Math.round(performance.now()), source }).catch(() => {}));
  });
  const [buscando, setBuscando] = createSignal<SearchFilter | null>(null);

  return { aviso, buscando, enCache, guardarCache, setAviso, setBuscando, setEnCache, shellCache, workspaceActual, workspacesDeLaFranja };
}
