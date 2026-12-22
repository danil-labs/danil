import { manifiesto, t } from "../../../ui/src/lib/i18n";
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
import { readLastWorkspace } from "../../../session/src/last-workspace";
import { activeWorkspaceContext, displayWorkspaceContext } from "../../../session/src/workspace-context";
import { machines } from "../../../features/machines/src/queries/store";
import { resolveActivePlatformContext, resolveActiveWorkspaceName } from "../shell/session-groups";
import { type createSessionMutations as T_createSessionMutations } from "../../../features/projects/src";
import { type ClonEnCurso } from "../../../features/projects/src/screens/AddWorkdir.tsx";
import { type SessionRow } from "../../../features/projects/src/screens/Sessions.tsx";
import { type AttentionStore } from "../../../features/projects/src/screens/workspace-session.ts";
import { type Workspace } from "../../../features/settings/src/queries/workspaces-store";
import { capabilities } from "../../../host/src/platform";
import { sealFirstFreeWorkspace } from "../shell/first-free-workspace";
import AppTools from "../shell/AppTools";
import type { SearchFilter } from "../shell/GlobalSearch.tsx";
import ColumnaLateral from "../shell/SideColumn";
import Sidebar from "../shell/Sidebar";
import SidebarUsageBar from "../shell/SidebarUsageBar";
import type { createUsage } from "../shell/usage";
import WorkspaceColumn from "../shell/WorkspaceColumn";
import { flattenTasks } from "../shell/sidebarTasks";
import { createFreeRouterConsent } from "./chatSlots";
import { ConexionesMenu, ControlesDeVentana, GlobalSearch, MachinesLicense, Onboarding, onceTrue, ViewerDrawer } from "./lazy-screens";
import { WebPlanGates } from "./web-plan-gates";
import { Show, Suspense, createEffect, type Accessor, type JSX, type Setter } from "solid-js";
import type { PluginRailItem } from "../../../platform-client/src/extensions.ts";
import type { CreateWorkspaceProjectInput, WorkspaceProject } from "../../../platform-client/src/workspace-projects";
import {
  INBOX_PLUGIN_ID,
  channelsPlugin,
  connectorsPlugin,
  inboxAgentPlugin,
  isPluginRailItemActive,
  pluginTargetFromRailItem,
  resolvePluginRailBadge,
} from "../shell/inbox-plugin";
import type { ResolvedExtensionsState } from "../shell/extensions-gate";
import { CORE_RAIL_SECTION_IDS } from "../shell/rail-layout";
import type { ChannelsPlanState } from "../shell/business-channels";
import { organizationDisplayLabel, resolveActiveOrganizationInfo } from "../shell/organization-label";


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
  catalogReady?: Accessor<boolean>;
  sessionsRetrying?: Accessor<boolean>;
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
  shellCacheWorkspace?: string | null;
  sidebar: { colapsado: () => boolean; alternar: () => boolean | void };
  taskDrag: { source: Accessor<string | null>; cursor: Accessor<DragPoint | null>; destination: Accessor<{ folder: string } | null>; start: (id: string, event: PointerEvent) => void };
  ubicarProyecto?: (id: string, defaultPath?: string | null) => Promise<void>;
  viewerDrawer: ViewerDrawerStore;
  vivas: Accessor<string[]>;
  workspaceActivo: Accessor<string | null>;
  workspaceActual: () => Workspace | null;
  workspaceProjects: Accessor<WorkspaceProject[]>;
  workspaceProjectsLoading?: Accessor<boolean>;
  selectedWorkspaceProject: () => string | null;
  onSelectWorkspaceProject: (id: string) => void;
  onNewTaskInWorkspaceProject: (id: string) => void;
  onCreateWorkspaceProject: (input: CreateWorkspaceProjectInput) => void | Promise<void>;
  onUpdateWorkspaceProject: (id: string, input: CreateWorkspaceProjectInput) => void | Promise<void>;
  onConfigureWorkspaceProject: (id: string) => void;
  onArchiveWorkspaceProject: (id: string) => void | Promise<void>;
  editingWorkspaceProject: () => WorkspaceProject | null;
  onCloseEditWorkspaceProject: () => void;
  /** Plan de la organización activa para etiquetas de cabecera; no bloquea entradas ni acciones. */
  channelsPlan: ChannelsPlanState;
  /** Extensiones resueltas (`installedIds` y `ui.rail[]`) de la organización activa. */
  resolvedExtensions?: Accessor<ResolvedExtensionsState>;
  /** Contador de mensajes sin leer emitido por el puente de Mensajería (`ui/badge`). */
  messagingUnread?: Accessor<number>;
  /** Contadores emitidos por `PluginFrame` (`ui/badge`) indexados por clave de entrada. */
  pluginBridgeBadges?: Accessor<Record<string, number>>;
};

export function createColumnasDePrincipal(deps: ColumnasDePrincipalDeps) {
  const { activeView, Conversacion, abrirLlevarCarpeta, abrirProyecto, abrirSesion, abrirTraer, agent, agents, alta, arrastrando, arrastrarTarea, attention, borrarProyecto, buscando, catalogReady, channelsPlan, clonEnCurso, consumo, deleteTask, editingWorkspaceProject, enCache, enLaMaquinaDelGrupo, etaparSesion, fijarSesion, hablandoCon, hablarConEncargado, loadingWorkspace, modelosParaAgentes, moverSesion, nuevaSesion, onArchiveWorkspaceProject, onCloseEditWorkspaceProject, onConfigureWorkspaceProject, onCreateWorkspaceProject, onNewTaskInWorkspaceProject, onSelectWorkspaceProject, onUpdateWorkspaceProject, openAgentProfile, permissions, project, projectList, proyectoAbierto, proyectosDelRiel, renombrarProyecto, renombrarSesion, selectedWorkspaceProject, sesiones, sesionesDelRiel, sessionId, sessionsRetrying, setAlta, setAnadiendoCarpeta, setBuscando, setInicioDeCarpeta, setInput, setSettings, settings, shellCacheWorkspace, sidebar, taskDrag, ubicarProyecto, viewerDrawer, vivas, workspaceActivo, workspaceActual, workspaceProjects, workspaceProjectsLoading } = deps;
  // La búsqueda y el visor se piden la primera vez que hacen falta y luego siguen montados como antes.
  const buscoAlgunaVez = onceTrue(() => buscando() !== null);
  const visorAlgunaVez = onceTrue(() => viewerDrawer.items().length > 0);
  const sidebarViewWorkspace = () => {
    const active = workspaceActivo();
    if (active) return active;
    if (enCache() && shellCacheWorkspace) return shellCacheWorkspace;
    return readLastWorkspace()?.workspace ?? null;
  };
  const activeOrganizationLabel = () => {
    const info = resolveActiveOrganizationInfo(
      workspaceActivo(),
      activeWorkspaceContext() ?? displayWorkspaceContext(),
      channelsPlan.access(),
    );
    if (!info) return null;
    const label = organizationDisplayLabel(info);
    return label || null;
  };
  const pluginRailItems = () => deps.resolvedExtensions?.().railItems ?? [];
  const isPluginRailActive = (item: PluginRailItem) => isPluginRailItemActive(activeView.view(), item);
  const pluginRailBadge = (item: PluginRailItem) =>
    resolvePluginRailBadge(item, deps.messagingUnread?.(), deps.pluginBridgeBadges?.());
  const openPluginRailItem = (item: PluginRailItem) =>
    activeView.openPlugin(pluginTargetFromRailItem(item, manifiesto().codigo));
  createEffect(() => {
    const ext = deps.resolvedExtensions?.();
    const current = activeView.view();
    if (!ext?.ready || ext.source === "degraded" || current.kind !== "plugin" || !current.extensionId) return;
    if (ext.installedIds.includes(current.extensionId)) return;
    const fallback = ext.railItems[0];
    if (fallback) activeView.openPlugin(pluginTargetFromRailItem(fallback, manifiesto().codigo));
    else activeView.openDraft(project());
  });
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
        {/* Perezoso: se pide la primera vez que se abre la búsqueda. */}
        <Show when={buscoAlgunaVez()}>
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
        </Show>
        {/* El velo del marco cubre la columna y el hueco alrededor de la caja: un solo tono también en la esquina. */}
        <div class="tab-veil window-frame relative flex min-h-0 flex-1 overflow-visible py-3.5 pr-3.5 pl-1">
          <WorkspaceColumn
            attention={attention.list()}
            sidebarCollapsed={sidebar.colapsado()}
            onToggleSidebar={sidebar.alternar}
            onSettings={(panel) => setSettings(panel ?? "")}
            onReportarBug={() => setInput(t("chat.composer.bug_report_starter"))}
            tools={<>
            <ConexionesMenu
              triggerClass="size-8 rounded-md"
              onManage={() => setSettings("extensions")}
              onOpenChannels={() => activeView.openPlugin(channelsPlugin())}
              onOpenConnectors={() => activeView.openPlugin(connectorsPlugin())}
              platformContext={() => resolveActivePlatformContext(workspaceActivo(), activeWorkspaceContext() ?? displayWorkspaceContext())}
            />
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
          <div class="relative flex min-h-0 min-w-0 flex-1 overflow-hidden rounded-[var(--radius-surface)] bg-surface" data-surface="">
          {/* Los topes los pone quien monta: el ancho por debajo del
              cual algo deja de caber solo lo sabe su contenido. Por
              debajo de 220 los títulos del historial dejan de caber; por
              encima de 420 la barra empieza a comer la conversación. */}
          <ColumnaLateral
            lado="left"
            colapsada={sidebar.colapsado()}
            clave="sidebar.width"
            ancho={260}
            min={220}
            max={420}
            etiqueta={t("shell.column.sidebar_width")}
          >
            <div class="relative h-full min-h-0 w-full min-w-0">
            {/* Las otras máquinas se ven por el relay, que es de pago: si la flota lo
                detuvo por la licencia, el aviso de Danil (el pago vive en la web). */}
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
              sessions={sesionesDelRiel()}
              loadingWorkspace={loadingWorkspace()}
              sessionsReady={
                Boolean(workspaceActivo()) &&
                !loadingWorkspace() &&
                !enCache() &&
                (catalogReady ? catalogReady() : true) &&
                !(sessionsRetrying ? sessionsRetrying() : false) &&
                "" in sesiones() &&
                projectList().every((p) => p.id in sesiones())
              }
              viewKey={sidebarViewKey(sidebarViewWorkspace())}
              workspace={workspaceActivo()}
              cachedTasks={enCache()}
              onHablarCon={hablarConEncargado}
              onAgentProfile={openAgentProfile}
              onBringHere={(p, id) => void abrirTraer(p, id)}
              onCarryFolder={machines().length > 1 ? (id, machine) => void abrirLlevarCarpeta(id, machine) : undefined}
              current={sessionId() ?? activeView.provisionalId()}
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
                void abrirSesion(p, id);
              }}
              onNew={() => nuevaSesion()}
              onAddProject={() => setAnadiendoCarpeta(true)}
              onRenombrarProyecto={(id, name) =>
                void renombrarProyecto(id, name)
              }
              onUbicarProyecto={capabilities().nativeWindow && ubicarProyecto ? (id, dir) => void ubicarProyecto(id, dir) : undefined}
              onBorrarProyecto={borrarProyecto}
              clon={clonEnCurso()}
              onAbrirClon={() => setAnadiendoCarpeta(true)}
              proyectoAbierto={proyectoAbierto()}
              carpetaDelBorrador={activeView.view().kind === "draft" && !hablandoCon() ? project() || null : null}
              onAbrirProyecto={(id, machine) => { abrirProyecto(id); enLaMaquinaDelGrupo(machine); }}
              /* El proyecto viaja en el mismo gesto que abre el borrador. */
              onNuevaTareaEn={(id, machine) => { nuevaSesion(id); enLaMaquinaDelGrupo(machine); }}
              onDelete={(p, id, members) => deleteTask(p, id, members)}
              onMove={(p, id, a) => void moverSesion(p, id, a)}
              onEtapa={(p, id, etapa) => void etaparSesion(p, id, etapa)}
              onPin={fijarSesion}
              onRenombrar={(p, id, title) =>
                renombrarSesion(p, id, title)
              }
              onSettings={(panel) => setSettings(panel ?? "")}
              workspaceName={resolveActiveWorkspaceName(workspaceActivo(), workspaceActual()?.name)}
              organizationLabel={activeOrganizationLabel()}
              sidebarExtra={capabilities().sidebarExtra?.()}
              searchOpen={buscando() !== null}
              onSearch={() => setBuscando("all")}
              onAddWorkdir={(mode) => {
                setInicioDeCarpeta(mode);
                setAnadiendoCarpeta(true);
              }}
              hiddenSections={pluginRailItems().length === 0 ? [CORE_RAIL_SECTION_IDS.PLUGINS] : undefined}
              pluginRailItems={pluginRailItems()}
              isPluginRailActive={isPluginRailActive}
              pluginRailBadge={pluginRailBadge}
              onOpenPluginRailItem={openPluginRailItem}
              selectedInboxAgentId={
                activeView.activePluginId() === INBOX_PLUGIN_ID &&
                activeView.activePluginNavigation()?.module === "agents"
                  ? (activeView.activePluginNavigation()?.agentId ?? null)
                  : null
              }
              onOpenInboxAgent={(id, name) => activeView.openPlugin(inboxAgentPlugin(id, name))}
              workspaceProjects={workspaceProjects()}
              workspaceProjectsLoading={workspaceProjectsLoading?.() ?? false}
              selectedWorkspaceProject={selectedWorkspaceProject()}
              onSelectWorkspaceProject={onSelectWorkspaceProject}
              onNewTaskInWorkspaceProject={onNewTaskInWorkspaceProject}
              onCreateWorkspaceProject={onCreateWorkspaceProject}
              onUpdateWorkspaceProject={onUpdateWorkspaceProject}
              onConfigureWorkspaceProject={onConfigureWorkspaceProject}
              onArchiveWorkspaceProject={onArchiveWorkspaceProject}
              editingWorkspaceProject={editingWorkspaceProject()}
              onCloseEditWorkspaceProject={onCloseEditWorkspaceProject}
              activeCoreView={activeView.view().kind === "terminal" ? "terminal" : activeView.view().kind === "browser" ? "browser" : null}
              onOpenTerminal={() => activeView.openTerminal()}
              onOpenBrowser={() => activeView.openBrowser()}
            />
            </div>
            <Show when={!sidebar.colapsado()}>
              <SidebarUsageBar
                usage={consumo}
                agent={agent()}
                agents={agents()}
                workspace={sidebarViewWorkspace()}
                activeWorkspace={workspaceActivo()}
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
            <Conversacion />
          </div>

          <Show when={visorAlgunaVez()}>
            <ViewerDrawer drawer={viewerDrawer} visible={settings() === null && !alta()} />
          </Show>
          {/* Web: los planes de Free (F3) o retomar un alta pagada (F7), encima de la app y sin tapar el riel. */}
          <WebPlanGates workspaceActivo={workspaceActivo} />

          </div>
        </div>
      </Show>
  );
  return { ColumnasDePrincipal };
}
