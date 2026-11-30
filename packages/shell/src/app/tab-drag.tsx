import { type Accessor, type Setter } from "solid-js";
import { type ActiveViewStore } from "../../../ui/src/lib/activeView.ts";
import { type Project, type Source } from "../../../ui/src/lib/model.ts";
import { createPointerDrag } from "../../../ui/src/lib/pointer-drag";
import { esProvisional } from "../../../ui/src/lib/taskDraft";
import { type TaskFiles } from "../../../ui/src/lib/taskFiles.ts";
import { type ViewerDrawerStore } from "../../../ui/src/lib/viewerDrawer.ts";
import { arbolesDe, contiene, ubicar } from "../../../features/code/src/queries/treeKind";
import { machineName, machineOf, machines, senderTaskId, setRunOn } from "../../../features/machines/src/queries/store";
import { createSessionMutations, type createDeskStrip as T_createDeskStrip, type createWorkspaceSession as T_createWorkspaceSession } from "../../../features/projects/src";
import { type SessionRow } from "../../../features/projects/src/screens/Sessions";
import { type WorkspaceStore } from "../../../features/projects/src/screens/workspace-session.ts";
import { capabilities } from "../../../host/src/platform";
import { esDeCodigo } from "../../../ui/src/lib/workdirKind";

export type TabDragDeps = {
  abrirBorradorDeAgente: (enProyecto: string, name: string) => void;
  abrirSesion: (proyecto: string, id: string, propagateError?: boolean) => Promise<void>;
  activeView: ActiveViewStore;
  archivosDeTarea: TaskFiles;
  claveAbierta: () => string;
  contextConfirmed: Accessor<boolean>;
  deLaTarea: (id: string | null | undefined) => { headers: { "x-terminus-machine": string } } | undefined;
  draftOptions: () => { headers: { "x-terminus-machine": string } } | undefined;
  drafts: ReturnType<typeof T_createDeskStrip>["drafts"];
  escritorio: Accessor<string | null>;
  filaDe: (id: string) => SessionRow | undefined;
  folder: Accessor<string | null>;
  irAlBlanco: (enProyecto?: string, agent?: string | null) => void;
  llaveDeBorrador: (proyecto: string | undefined) => string;
  maquinaDeLaVentana: () => string;
  nuevaSesion: (enProyecto?: string) => void;
  olvidarTarea: (session: string) => void;
  opcionesDeLaTarea: (id: string | null | undefined, workspace: string | null | undefined) => { headers: { [k: string]: string } };
  project: Accessor<string>;
  projectCatalog: ReturnType<typeof T_createWorkspaceSession>["projectCatalog"];
  projectList: Accessor<Project[]>;
  proyectoAbierto: Accessor<string | null>;
  readRevision: Accessor<number>;
  refreshSessions: (proyectos: string[]) => Promise<void>;
  retirarNaciendo?: (id: string) => void;
  setSesiones?: Setter<Record<string, SessionRow[]>>;
  sessionId: Accessor<string | null>;
  setError: Setter<string | null>;
  setRetoques: Setter<Record<string, { cambio: Partial<SessionRow>; n: number }>>;
  setTaskSources: Setter<Source[] | null>;
  setTaskSourcesError: Setter<string | null>;
  soltarHilo: (session: string) => void;
  sources: Accessor<Source[]>;
  threads: ReturnType<typeof T_createDeskStrip>["threads"];
  viewerDrawer: ViewerDrawerStore;
  workspaceActivo: Accessor<string | null>;
  workspaceContext: WorkspaceStore;
};

export function createTabDrag(deps: TabDragDeps) {
  const { abrirBorradorDeAgente, abrirSesion, activeView, archivosDeTarea, claveAbierta, contextConfirmed, deLaTarea, draftOptions, drafts, escritorio, filaDe, folder, irAlBlanco, llaveDeBorrador, nuevaSesion, opcionesDeLaTarea, project, projectCatalog, projectList, proyectoAbierto, readRevision, refreshSessions, sessionId, setError, setRetoques, setTaskSources, setTaskSourcesError, soltarHilo, sources, threads, viewerDrawer, workspaceActivo, workspaceContext, retirarNaciendo, setSesiones } = deps;
  const maquinaDeLaVentana: TabDragDeps["maquinaDeLaVentana"] = (...a: Parameters<TabDragDeps["maquinaDeLaVentana"]>) => deps.maquinaDeLaVentana(...a);
  const olvidarTarea: TabDragDeps["olvidarTarea"] = (...a: Parameters<TabDragDeps["olvidarTarea"]>) => deps.olvidarTarea(...a);

  let railDrag: { project: string; row: SessionRow } | null = null;
  const taskDrag = createPointerDrag({
    scope: () => `${workspaceActivo()}\u0000${escritorio()}`,
    canStart: (id) => railDrag?.row.id === id && !!filaDe(id),
    locate: (point) => {
      const folder = railDrag && !railDrag.row.parent && !railDrag.row.chat_de_agente
        ? document.elementFromPoint(point.x, point.y)?.closest<HTMLElement>("[data-destino]")?.dataset.destino
        : undefined;
      return folder !== undefined && folder !== railDrag?.project ? { folder } : null;
    },
    scroll(point) {
      const rail = railDrag ? document.elementFromPoint(point.x, point.y)
        ?.closest<HTMLElement>("[data-arrastre-scroll]") : null;
      return rail ? { element: rail, axis: "y" } : null;
    },
    drop(id, destino) {
      if (railDrag) void moverSesion(railDrag.project, id, destino.folder);
    },
  });
  const arrastrando = taskDrag.source;
  const cursor = taskDrag.cursor;
  const arrastrarTarea = (project: string, row: SessionRow, event: PointerEvent) => {
    if (event.button !== 0 || event.isPrimary === false) return;
    if (esProvisional(row.id) || (row.workspace && row.workspace !== workspaceActivo())) return;
    railDrag = { project, row };
    taskDrag.start(row.id, event);
  };
  const tituloArrastrado = (id: string) =>
    (railDrag?.row.id === id ? railDrag.row.title : filaDe(id)?.title) ?? "";

  const { deleteTarget, setDeleteTarget, setDeletingEditors, editorDeletionLocked, deleteTask, deletedTaskMembers, dirtyTaskFiles, moverSesion, etaparSesion, fijarSesion, renombrarSesion, adjuntarFuente, quitarFuente, taskMaterialOptions, materialTarget, cambiarRama, abrirRuta, archivoMovido, archivoBorrado, reatarVistaPrevia, abrirEnlace, abrirNavegador, abrirSitio, abrirPorRel, exportarChat, forkDesde } = createSessionMutations({
    abrirBorradorDeAgente,
    abrirSesion,
    activeView,
    arbolesDe,
    archivosDeTarea,
    capabilities,
    claveAbierta,
    contiene,
    contextConfirmed,
    deLaTarea,
    draftOptions,
    drafts,
    esDeCodigo,
    filaDe,
    folder,
    irAlBlanco,
    llaveDeBorrador,
    machineName,
    machineOf,
    machines,
    get maquinaDeLaVentana() { return maquinaDeLaVentana; },
    nuevaSesion,
    olvidarTarea: (session) => olvidarTarea(session),
    opcionesDeLaTarea,
    project,
    projectCatalog,
    projectList,
    proyectoAbierto,
    readRevision,
    refreshSessions,
    retirarNaciendo,
    senderTaskId,
    sessionId,
    setError,
    setRetoques,
    setRunOn,
    setSesiones,
    setTaskSources,
    setTaskSourcesError,
    soltarHilo,
    sources,
    threads,
    ubicar,
    viewerDrawer,
    workspaceActivo,
    workspaceContext,
  });

  return { abrirEnlace, abrirNavegador, abrirPorRel, abrirRuta, abrirSitio, adjuntarFuente, archivoBorrado, archivoMovido, arrastrando, arrastrarTarea, cambiarRama, cursor, deleteTarget, deleteTask, deletedTaskMembers, dirtyTaskFiles, editorDeletionLocked, etaparSesion, exportarChat, fijarSesion, forkDesde, materialTarget, moverSesion, quitarFuente, reatarVistaPrevia, renombrarSesion, setDeleteTarget, setDeletingEditors, taskDrag, taskMaterialOptions, tituloArrastrado };
}
