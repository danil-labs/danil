import { t } from "../../../ui/src/lib/i18n";
import { type Agent, type Project } from "../../../ui/src/lib/model.ts";
import { type ActiveViewStore } from "../../../ui/src/lib/activeView.ts";
import { type CatalogosDeModelos } from "../../../ui/src/lib/models.ts";
import { type DragPoint } from "../../../ui/src/lib/pointer-drag.ts";
import { sidebarViewKey } from "../../../ui/src/lib/sidebarView";
import { type Superficie } from "../../../ui/src/lib/surfaces.ts";
import { type TextEdit } from "../../../ui/src/lib/taskMentions.ts";
import { type ViewerDrawerStore } from "../../../ui/src/lib/viewerDrawer.ts";
import { type InicioDeCarpeta } from "../../../ui/src/lib/workdirKind.ts";
import { type PermissionRequest } from "../../../features/chat/src/screens/Chat.tsx";
import { machines } from "../../../features/machines/src/queries/store";
import { type createSessionMutations as T_createSessionMutations } from "../../../features/projects/src";
import { type ClonEnCurso } from "../../../features/projects/src/screens/AddWorkdir.tsx";
import { type SessionRow } from "../../../features/projects/src/screens/Sessions.tsx";
import { type AttentionStore } from "../../../features/projects/src/screens/workspace-session.ts";
import { ConexionesMenu } from "../../../features/settings/src/screens/Tools";
import { type Workspace } from "../../../features/settings/src/queries/workspaces-store";
import { capabilities } from "../../../host/src/platform";
import { sealFirstFreeWorkspace } from "../shell";
import AppTools from "../shell/AppTools";
import GlobalSearch from "../shell/GlobalSearch";
import { type SearchFilter } from "../shell/GlobalSearch.tsx";
import ColumnaLateral from "../shell/SideColumn";
import Sidebar from "../shell/Sidebar";
import SidebarUsageBar from "../shell/SidebarUsageBar";
import type { createUsage } from "../shell/usage";
import WorkspaceColumn from "../shell/WorkspaceColumn";
import ViewerDrawer from "../shell/ViewerDrawer";
import ControlesDeVentana from "../shell/WindowControls";
import { flattenTasks } from "../shell/sidebarTasks";
import { createFreeRouterConsent } from "./chatSlots";
import { MachinesLicense, Onboarding } from "./lazy-screens";
import { Show, Suspense, createEffect, createMemo, createSignal, type Accessor, type JSX, type Setter } from "solid-js";
import { INBOX_PLUGIN_ID, inboxPlugin } from "../shell/inbox-plugin";
import type { CreateWorkspaceProjectInput, WorkspaceProjectItem } from "../shell/ProjectsSection";
import WorkspaceProjectView, { type ProjectTaskEntry } from "../shell/WorkspaceProjectView";
import type { WorkspaceProjectRecord } from "../../../platform-client/src/workspace-projects";
import { sessionRailState } from "../shell/session-groups";

const bareTaskRef = (id: string) => {
  const tilde = id.indexOf("~");
  return tilde >= 0 ? id.slice(tilde + 1) : id;
};


/** Lo que el bloque usaba del cuerpo de App. */
export type ColumnasDePrincipalDeps = {
  abrirLlevarCarpeta: (id: string, machine?: string) => Promise<void>;
  abrirProyecto: (id: string) => void;
  abrirSesion: (proyecto: string, id: string, propagateError?: boolean) => Promise<void>;
  abrirTraer: (proyecto: string | undefined, id: string) => Promise<void>;
  activeView: ActiveViewStore;
  agent: Accessor<string>;
  agents: Accessor<Agent[]>;
  alta: Accessor<boolean>;
  arrastrando: Accessor<string | null>;
  arrastrarTarea: (project: string, row: SessionRow, event: PointerEvent) => void;
  attention: AttentionStore;
  borrarProyecto: (id: string) => Promise<void>;
  buscando: Accessor<SearchFilter | null>;
  clonEnCurso: Accessor<ClonEnCurso | null>;
  consumo: ReturnType<typeof createUsage>;
  Conversacion: () => JSX.Element;
  deleteTask: (project: string, id: string, members?: number) => void;
  enCache: Accessor<boolean>;
  enLaMaquinaDelGrupo: (machine: string | undefined) => void;
  etaparSesion: ReturnType<typeof T_createSessionMutations>["etaparSesion"];
  fijarSesion: (proyecto: string, id: string, pinned: boolean) => Promise<void>;
  hablandoCon: Accessor<{ project: string; name: string } | null>;
  hablarConEncargado: (enProyecto: string, name: string) => void;
  loadingWorkspace: Accessor<boolean>;
  modelosParaAgentes: Accessor<{ superficies: Superficie[]; catalogos: CatalogosDeModelos }>;
  moverSesion: (de: string, id: string, a: string) => Promise<void>;
  nuevaSesion: (enProyecto?: string) => void;
  openAgentProfile: (enProyecto: string, name: string) => void;
  permissions: Accessor<PermissionRequest[]>;
  project: Accessor<string>;
  projectList: Accessor<Project[]>;
  proyectoAbierto: Accessor<string | null>;
  proyectosDelRiel: Accessor<Project[]>;
  renombrarProyecto: (id: string, name: string) => Promise<void>;
  renombrarSesion: (proyecto: string, id: string, title: string) => Promise<boolean>;
  sesiones: Accessor<Record<string, SessionRow[]>>;
  sesionesDelRiel: () => { [k: string]: SessionRow[] };
  sessionId: Accessor<string | null>;
  setAlta: Setter<boolean>;
  setAnadiendoCarpeta: Setter<boolean>;
  setBuscando: Setter<SearchFilter | null>;
  setInicioDeCarpeta: Setter<InicioDeCarpeta | null>;
  setInput: (value: string, inputType?: string, change?: TextEdit) => void;
  setSettings: Setter<string | null>;
  settings: Accessor<string | null>;
  sidebar: { colapsado: () => boolean; alternar: () => boolean | void };
  taskDrag: { source: Accessor<string | null>; cursor: Accessor<DragPoint | null>; destination: Accessor<{ folder: string } | null>; start: (id: string, event: PointerEvent) => void };
  viewerDrawer: ViewerDrawerStore;
  vivas: Accessor<string[]>;
  workspaceActivo: Accessor<string | null>;
  workspaceActual: () => Workspace | null;
};

export function createColumnasDePrincipal(deps: ColumnasDePrincipalDeps) {
  const { activeView, Conversacion, abrirLlevarCarpeta, abrirProyecto, abrirSesion, abrirTraer, agent, agents, alta, arrastrando, arrastrarTarea, attention, borrarProyecto, buscando, clonEnCurso, consumo, deleteTask, enCache, enLaMaquinaDelGrupo, etaparSesion, fijarSesion, hablandoCon, hablarConEncargado, loadingWorkspace, modelosParaAgentes, moverSesion, nuevaSesion, openAgentProfile, permissions, project, projectList, proyectoAbierto, proyectosDelRiel, renombrarProyecto, renombrarSesion, sesiones, sesionesDelRiel, sessionId, setAlta, setAnadiendoCarpeta, setBuscando, setInicioDeCarpeta, setInput, setSettings, settings, sidebar, taskDrag, viewerDrawer, vivas, workspaceActivo, workspaceActual } = deps;

  const [rawWorkspaceProjects, setRawWorkspaceProjects] = createSignal<WorkspaceProjectRecord[]>([]);
  const [taskProjectMap, setTaskProjectMap] = createSignal<Record<string, string>>({});
  const [selectedWorkspaceProjectId, setSelectedWorkspaceProjectId] = createSignal<string | null>(null);
  const [pendingProjectForNewTask, setPendingProjectForNewTask] = createSignal<string | null>(null);
  let lastSeenSessionId: string | null = null;

  createEffect(() => {
    const ws = workspaceActivo();
    const source = capabilities().accountProjects;
    // Re-read once Desk session contexts finish loading.
    const _sessionGroupsCount = sessionRailState()?.groups()?.length ?? 0;
    void _sessionGroupsCount;
    setSelectedWorkspaceProjectId(null);
    setPendingProjectForNewTask(null);
    if (!ws || !source) {
      setRawWorkspaceProjects([]);
      setTaskProjectMap({});
      return;
    }
    let cancelled = false;
    void source.read(ws).then((snapshot) => {
      if (cancelled || workspaceActivo() !== ws) return;
      if (!snapshot) {
        setRawWorkspaceProjects([]);
        setTaskProjectMap({});
        return;
      }
      setRawWorkspaceProjects(snapshot.projects);
      setTaskProjectMap(snapshot.taskProjects);
    });
    return () => {
      cancelled = true;
    };
  });

  // Auto-assign a newly created task when initiated from a Project view.
  createEffect(() => {
    const sid = sessionId();
    const pendingProject = pendingProjectForNewTask();
    if (sid && sid !== lastSeenSessionId && pendingProject) {
      const ws = workspaceActivo();
      const source = capabilities().accountProjects;
      const ref = bareTaskRef(sid);
      setPendingProjectForNewTask(null);
      setTaskProjectMap((prev) => ({ ...prev, [ref]: pendingProject }));
      if (ws && source) {
        void source.assignTask(ws, ref, pendingProject);
      }
    }
    lastSeenSessionId = sid;
  });

  const activeProjectIds = createMemo(() => new Set(rawWorkspaceProjects().map((p) => p.id)));

  const projectOfRow = (row: SessionRow): string | null => {
    const map = taskProjectMap();
    const pid = map[row.id] ?? map[bareTaskRef(row.id)] ?? null;
    return pid && activeProjectIds().has(pid) ? pid : null;
  };

  const standaloneSesionesDelRiel = createMemo(() => {
    const source = sesionesDelRiel();
    if (rawWorkspaceProjects().length === 0) return source;
    const out: Record<string, SessionRow[]> = {};
    for (const [folderId, rows] of Object.entries(source)) {
      out[folderId] = rows.filter((row) => projectOfRow(row) === null);
    }
    return out;
  });

  const taskEntriesByProject = createMemo(() => {
    const folderNames = new Map(projectList().map((f) => [f.id, f.name]));
    const byProject = new Map<string, ProjectTaskEntry[]>();
    const standalone: ProjectTaskEntry[] = [];
    for (const [folderId, rows] of Object.entries(sesionesDelRiel())) {
      const folderName = folderId ? folderNames.get(folderId) ?? null : null;
      for (const row of rows) {
        const pid = projectOfRow(row);
        const entry: ProjectTaskEntry = { folderId, folderName, row, taskRef: bareTaskRef(row.id) };
        if (pid) {
          const list = byProject.get(pid);
          if (list) list.push(entry);
          else byProject.set(pid, [entry]);
        } else {
          standalone.push(entry);
        }
      }
    }
    return { byProject, standalone };
  });

  const workspaceProjectItems = createMemo<WorkspaceProjectItem[]>(() => {
    const { byProject } = taskEntriesByProject();
    return rawWorkspaceProjects().map((p) => ({
      id: p.id,
      name: p.name,
      folderIds: p.folders.map((f) => f.id),
      botNames: p.bots,
      taskCount: byProject.get(p.id)?.length ?? 0,
    }));
  });

  const selectedWorkspaceProjectItem = createMemo(
    () => workspaceProjectItems().find((p) => p.id === selectedWorkspaceProjectId()) ?? null,
  );

  const handleCreateWorkspaceProject = (input: CreateWorkspaceProjectInput) => {
    const ws = workspaceActivo();
    const source = capabilities().accountProjects;
    if (!ws || !source) return;
    void source.create(ws, input).then((created) => {
      if (!created || workspaceActivo() !== ws) return;
      setRawWorkspaceProjects((prev) => [...prev, created]);
      setSelectedWorkspaceProjectId(created.id);
    });
  };

  const handleAssignTaskToProject = (taskRef: string, projectId: string | null) => {
    const ws = workspaceActivo();
    const source = capabilities().accountProjects;
    setTaskProjectMap((prev) => {
      const next = { ...prev };
      if (projectId) next[taskRef] = projectId;
      else delete next[taskRef];
      return next;
    });
    if (ws && source) {
      void source.assignTask(ws, taskRef, projectId);
    }
  };

  const ColumnasDePrincipal = () => (
      <Show
        when={!alta()}
        fallback={
          <Suspense fallback={null}>
            <Onboarding
              /* Por el mismo evento que usa el selector de workspace: quien acaba
                 de crear el primero no tiene por qué saber cómo se recarga esta
                 pantalla. */
              onListo={() => {
                setAlta(false);
                window.dispatchEvent(new CustomEvent("harness:workspace"));
              }}
              sealFirstFreeWorkspace={sealFirstFreeWorkspace}
              ControlesDeVentana={ControlesDeVentana}
            />
          </Suspense>
        }
      >
        {/* El chasis se monta SIEMPRE, tenga o no fuente de contexto:
            detrás de `contextRoot`, un workspace recién creado no tenía
            riel lateral ni forma de escribir hasta señalar una carpeta,
            y eso contradecía el modelo —un proyecto dejó de ser un
            repo. */}

        {/* Las dos columnas son hermanas de ancho propio y usan
            `ColumnaLateral`, que documenta sus límites. */}
        <GlobalSearch
          open={buscando()}
          onClose={() => setBuscando(null)}
          tasks={buscando() === null ? [] : flattenTasks(sesionesDelRiel(), true)}
          folders={proyectosDelRiel()}
          projects={projectList()}
          onOpenTask={(p, id) => { void abrirSesion(p, id); }}
          onOpenFolder={abrirProyecto}
          onNewTask={(id) => nuevaSesion(id)}
        />
        {/* El velo del marco cubre la columna y el hueco alrededor de la caja: un solo tono también en la esquina. */}
        <div class="tab-veil window-frame relative flex min-h-0 flex-1 overflow-visible py-2 pr-2">
          <WorkspaceColumn
            attention={attention.list()}
            onSettings={(panel) => setSettings(panel ?? "")}
            onReportarBug={() => setInput(t("chat.composer.bug_report_starter"))}
            tools={<>
            <ConexionesMenu triggerClass="size-8 rounded-md" onManage={() => setSettings("mcp")} />
            <AppTools
              workspace={workspaceActivo()}
              trabajando={vivas()}
              conPestana={sessionId() ? [sessionId()!] : []}
              onAbrirTarea={(proyecto, session) => void abrirSesion(proyecto, session)}
              lookup={(session) => {
                for (const [id, rows] of Object.entries(sesiones())) {
                  const row = rows.find((r) => r.id === session);
                  if (row) return { title: row.title, project: projectList().find((p) => p.id === id)?.name };
                }
                return undefined;
              }}
            />
            </>}
          />
          {/* La superficie: barra, ventana y panel derecho, una caja redondeada pegada a la franja para fundirse con la pestaña activa. */}
          <div class="relative flex min-h-0 min-w-0 flex-1 overflow-hidden rounded-[10px] bg-surface" data-surface="">
          {/* Los topes los pone quien monta: el ancho por debajo del
              cual algo deja de caber solo lo sabe su contenido. Por
              debajo de 220 los títulos del historial dejan de caber; por
              encima de 420 la barra empieza a comer la conversación. */}
          <ColumnaLateral
            lado="left"
            colapsada={sidebar.colapsado()}
            anchoColapsado={48}
            clave="sidebar.width"
            ancho={260}
            min={220}
            max={420}
            etiqueta={t("shell.column.sidebar_width")}
          >
            <div class="relative h-full min-h-0 w-full min-w-0">
            {/* Las otras máquinas se ven por el relay, que es de pago: si la flota lo
                detuvo por la licencia, el aviso de Terminus (el pago vive en la web). */}
            <Show when={capabilities().machinesLicense?.() === "license_required" && !sidebar.colapsado()}>
              <div class="absolute inset-x-2 bottom-2 z-10 rounded-md border border-border bg-surface-raised p-3 shadow-sm" data-machines-license="">
                <MachinesLicense onRetry={() => capabilities().retryMachines?.()} />
              </div>
            </Show>
            <div
              class="flex h-full min-h-0 w-full min-w-0 flex-col"
              ref={(el) => createEffect(() => el.toggleAttribute("inert", enCache()))}
              aria-busy={enCache() || undefined}
              data-shell-cache={enCache() ? "" : undefined}
            >
            <div class="min-h-0 flex-1">
            <Sidebar
              projects={proyectosDelRiel()}
              modelos={modelosParaAgentes()} createFreeRouterConsent={createFreeRouterConsent}
              sessions={standaloneSesionesDelRiel()}
              workspaceProjects={workspaceProjectItems()}
              selectedWorkspaceProject={selectedWorkspaceProjectId()}
              onSelectWorkspaceProject={(id) => setSelectedWorkspaceProjectId((prev) => (prev === id ? null : id))}
              onCreateWorkspaceProject={handleCreateWorkspaceProject}
              loadingWorkspace={loadingWorkspace()}
              sessionsReady={"" in sesiones() && projectList().every((p) => p.id in sesiones())}
              viewKey={sidebarViewKey(workspaceActivo())}
              workspace={workspaceActivo()}
              onHablarCon={(enProyecto, name) => { setSelectedWorkspaceProjectId(null); hablarConEncargado(enProyecto, name); }}
              onAgentProfile={(enProyecto, name) => { setSelectedWorkspaceProjectId(null); openAgentProfile(enProyecto, name); }}
              onBringHere={(p, id) => void abrirTraer(p, id)}
              onCarryFolder={machines().length > 1 ? (id, machine) => void abrirLlevarCarpeta(id, machine) : undefined}
              current={selectedWorkspaceProjectId() ? null : (sessionId() ?? activeView.provisionalId())}
              vivas={(() => {
                const provisional = activeView.provisionalId();
                return provisional && !vivas().includes(provisional) ? [...vivas(), provisional] : vivas();
              })()}
        /* Qué tareas esperan que apruebes algo, aparte de `vivas`: pesa
           más, una que trabaja no necesita nada de ti, y una parada
           esperando tu aprobación no avanza hasta que vayas. */
        aprobando={permissions().map((p) => p.session)}
              collapsed={sidebar.colapsado()}
              onToggle={sidebar.alternar}
              draggedTask={arrastrando()}
              dragFolder={taskDrag.destination()?.folder}
              onDrag={arrastrarTarea}
              onPick={(p, id) => {
                setSelectedWorkspaceProjectId(null);
                void abrirSesion(p, id);
              }}
              onNew={() => { setSelectedWorkspaceProjectId(null); nuevaSesion(); }}
              onAddProject={() => setAnadiendoCarpeta(true)}
              onRenombrarProyecto={(id, name) =>
                void renombrarProyecto(id, name)
              }
              onBorrarProyecto={borrarProyecto}
              clon={clonEnCurso()}
              onAbrirClon={() => setAnadiendoCarpeta(true)}
              proyectoAbierto={proyectoAbierto()}
              carpetaDelBorrador={activeView.view().kind === "draft" && !hablandoCon() ? project() || null : null}
              onAbrirProyecto={(id, machine) => { setSelectedWorkspaceProjectId(null); abrirProyecto(id); enLaMaquinaDelGrupo(machine); }}
              /* El proyecto viaja en el mismo gesto que abre el borrador. */
              onNuevaTareaEn={(id, machine) => { setSelectedWorkspaceProjectId(null); nuevaSesion(id); enLaMaquinaDelGrupo(machine); }}
              onDelete={(p, id, members) => deleteTask(p, id, members)}
              onMove={(p, id, a) => void moverSesion(p, id, a)}
              onEtapa={(p, id, etapa) => void etaparSesion(p, id, etapa)}
              onPin={fijarSesion}
              onRenombrar={(p, id, title) =>
                renombrarSesion(p, id, title)
              }
              onSettings={(panel) => setSettings(panel ?? "")}
              workspaceName={workspaceActual()?.name ?? null}
              sidebarExtra={capabilities().sidebarExtra?.()}
              searchOpen={buscando() !== null}
              onSearch={() => setBuscando("all")}
              onAddWorkdir={(mode) => {
                setInicioDeCarpeta(mode);
                setAnadiendoCarpeta(true);
              }}
              inboxActive={!selectedWorkspaceProjectId() && activeView.activePluginId() === INBOX_PLUGIN_ID}
              inboxUnread={attention.of(workspaceActivo()).length}
              onShowInbox={() => { setSelectedWorkspaceProjectId(null); activeView.openPlugin(inboxPlugin()); }}
            />
            </div>
            <Show when={!sidebar.colapsado()}>
              <SidebarUsageBar
                usage={consumo}
                agent={agent()}
                agents={agents()}
                onManage={() => setSettings("proveedores-ia")}
              />
            </Show>
            </div>
            </div>
          </ColumnaLateral>

          {/* 30rem es lo que cabe en la caja sin partir el modelo ni el modo.
              Las columnas laterales encogen mil veces más rápido, hasta su
              mínimo; un factor menor que 1 aquí dejaría desbordar la fila. */}
          <div class="min-h-0 min-w-0 flex-[1_1_30rem] overflow-hidden work-background" data-conversacion>
            <Show
              when={selectedWorkspaceProjectItem()}
              fallback={<Conversacion />}
            >
              {(selectedProject) => (
                <WorkspaceProjectView
                  project={selectedProject()}
                  folders={projectList()}
                  tasks={taskEntriesByProject().byProject.get(selectedProject().id) ?? []}
                  standaloneTasks={taskEntriesByProject().standalone}
                  liveTaskIds={vivas()}
                  approvingTaskIds={permissions().map((p) => p.session)}
                  onOpenTask={(folderId, taskId) => {
                    setSelectedWorkspaceProjectId(null);
                    void abrirSesion(folderId, taskId);
                  }}
                  onNewTask={(folderId) => {
                    setPendingProjectForNewTask(selectedProject().id);
                    setSelectedWorkspaceProjectId(null);
                    nuevaSesion(folderId);
                  }}
                  onAssignTask={(taskRef) => handleAssignTaskToProject(taskRef, selectedProject().id)}
                  onUnassignTask={(taskRef) => handleAssignTaskToProject(taskRef, null)}
                />
              )}
            </Show>
          </div>

          <ViewerDrawer drawer={viewerDrawer} visible={settings() === null && !alta()} />

          </div>
        </div>
      </Show>
  );
  return { ColumnasDePrincipal };
}
