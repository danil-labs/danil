import { batch, createEffect, createMemo, createSignal, onCleanup, type Accessor, type Setter } from "solid-js";
import { callShellEngine } from "../../../session/src/shell-queries.ts";
import { t } from "../../../ui/src/lib/i18n";
import { type Project } from "../../../ui/src/lib/model.ts";
import { readShellCache, shellCacheWriter } from "../../../session/src/shellCache";
import { createSpaceNavigationOrder } from "../../../session/src/space-navigation-order";
import { createSpaceCatalog } from "./space-catalog";
import { type Space } from "../../../ui/src/lib/spaces";
import { createWorkspaces } from "../../../features/settings/src/queries/workspaces-store";
import { type SessionRow } from "../../../features/projects/src/screens/Sessions";
import { type SearchFilter } from "../shell/GlobalSearch";
import type { Frase } from "../../../ui/src/lib/prose";

export type SpacesStateDeps = {
  bloqueo: Accessor<Frase | null>;
  projectCatalog: { fromCache: (projects: Project[]) => void };
  projectList: Accessor<Project[]>;
  sesiones: Accessor<Record<string, SessionRow[]>>;
  setError: (msg: string) => void;
  setSesiones: Setter<Record<string, SessionRow[]>>;
  workspaceActivo: Accessor<string | null>;
  onCatalogSync?: () => void;
};

export function createSpacesState(deps: SpacesStateDeps) {
  const { bloqueo, projectCatalog, projectList, sesiones: rawSesiones, setError, setSesiones, workspaceActivo } = deps;

  const [rawSpaces, setSpaces] = createSignal<Space[]>([]);
  const onOrderFailure = () => setError(t("spaces.order.error"));
  const localOrder = createSpaceNavigationOrder(() => workspaceActivo() ?? "", onOrderFailure);
  const spaceCatalog = createSpaceCatalog(workspaceActivo, deps.onCatalogSync, onOrderFailure);
  const spaceOrder = {
    saving: () => spaceCatalog.saving(localOrder),
    arrange: <T extends { id: string }>(items: readonly T[]) => localOrder.arrange(items),
    save: (ids: string[]) => spaceCatalog.saveOrder(ids, localOrder),
  };
  const spaces = createMemo(() => spaceCatalog.arrange(rawSpaces(), localOrder));
  const sesiones = createMemo(() => spaceCatalog.projectSessions(rawSesiones()));
  const [escritorio, setEscritorio] = createSignal<string | null>(null);
  const workspacesDeLaFranja = createWorkspaces();
  const workspaceActual = () => workspacesDeLaFranja.actual();
  const activeSpace = () => spaces().find((i) => i.id === escritorio()) ?? null;
  const multipleSpaces = () => spaces().length > 1;
  const shellCache = readShellCache();
  const [enCache, setEnCache] = createSignal(shellCache !== null);
  if (shellCache) {
    batch(() => {
      projectCatalog.fromCache(shellCache.projects);
      setSesiones(shellCache.sessions);
      setSpaces(shellCache.spaces);
      setEscritorio(shellCache.desk);
    });
  }
  createEffect(() => {
    const rows = rawSpaces();
    const catalog = spaceCatalog.catalog();
    const currentSessions = rawSesiones();
    if (enCache() || bloqueo() || !catalog) return;
    if (rows.length > 0 && catalog.version === 0 && catalog.spaces.length === 0) {
      void spaceCatalog.sync(rows, currentSessions);
      return;
    }
    if (catalog.spaces.length > 0) {
      spaceCatalog.scheduleBackfill(currentSessions);
    }
  });
  const guardarCache = shellCacheWriter();
  createEffect(() => {
    const workspace = workspaceActivo();
    const snapshot = { workspace, projects: projectList(), sessions: sesiones(), spaces: spaces(), desk: escritorio() };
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
  onCleanup(() => window.removeEventListener("pagehide", guardarCache.flush));
  const pintadoDesde = new Set<string>();
  createEffect(() => {
    const source = enCache() ? "cache" : "engine";
    if (pintadoDesde.has(source) || !Object.values(sesiones()).some((filas) => filas.length > 0)) return;
    pintadoDesde.add(source);
    requestAnimationFrame(() =>
      void callShellEngine("window_painted", { at: Math.round(performance.now()), source }).catch(() => {}));
  });
  const [buscando, setBuscando] = createSignal<SearchFilter | null>(null);

  return { activeSpace, buscando, enCache, escritorio, guardarCache, multipleSpaces, rawSpaces, sesiones, setBuscando, setEnCache, setEscritorio, setSpaces, shellCache, spaceCatalog, spaceOrder, spaces, workspaceActual, workspacesDeLaFranja };
}
