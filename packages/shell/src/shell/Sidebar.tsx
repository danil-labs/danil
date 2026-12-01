import PanelLeftClose from "lucide-solid/icons/panel-left-close";
import Search from "lucide-solid/icons/search";
import SquarePen from "lucide-solid/icons/square-pen";
import { createEffect, createMemo, createSignal, lazy, on, Show, Suspense } from "solid-js";
import {
  createFullscreen,
  needsTrafficLightPadding,
  toggleMaximizeFromHeader,
} from "../../../host/src/window";
import { KeyedList } from "../../../ui/src/KeyedList";
import { LazyPart, retryableLazy } from "../../../ui/src/LazyPart";
import { puntoDelArrastre, tareaEnVuelo } from "../../../ui/src/lib/drag";
import { t } from "../../../ui/src/lib/i18n";
import { ariaDeAtajo } from "../../../ui/src/lib/shortcuts";
import { groupKey } from "../../../ui/src/lib/sidebarView";
import { cn } from "../../../ui/src/lib/utils";
import { BotonConAtajo, TeclaDeAtajo } from "../../../ui/src/Shortcut";
import { Skeleton } from "../../../ui/src/Skeleton";
import {
  SidebarContent,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  Sidebar as SidebarShell,
} from "../../../ui/src/sidebar";
import type { AgentDockProps } from "./AgentDock";
import type { CreateWorkspaceProjectInput, WorkspaceProjectItem } from "./ProjectsSection";
import { DEFAULT_PROJECT_COLOR, DEFAULT_PROJECT_ICON, normalizeProjectColor, normalizeProjectIcon, normalizeProjectIconImage } from "../../../ui/src/projectIcons";
import { resolvedRailSections } from "./rail-layout";
import { RailOrganizerMenu } from "./RailOrganizerMenu";
import { createDockDelRiel } from "./sidebar-dock";
import { createTareasDelRiel } from "./sidebar-groups";
import { createFilas, type SidebarProps } from "./sidebar-rows";
import { SidebarSections } from "./SidebarSections";

export { createSidebar } from "./sidebar-state";

const NewAgent = retryableLazy(() => import("../../../features/projects/src/screens/NewAgent"));

// Fuera de la carga inicial: el riel colapsado y el alta de proyecto llegan bajo demanda.
const CollapsedSidebarRail = lazy(() => import("./CollapsedSidebarRail"));
const NewWorkspaceProjectDialog = retryableLazy(() => import("./NewWorkspaceProjectDialog"));

function SidebarTasksSkeleton() {
  return (
    <div
      data-sidebar-loading=""
      role="status"
      aria-busy="true"
      aria-label={t("shell.sidebar.loading")}
      class="flex min-w-0 flex-col gap-2 px-1 pt-1"
    >
      <div aria-hidden="true" class="px-1 py-1.5">
        <Skeleton class="h-3 w-20 rounded-sm" />
      </div>
      <div aria-hidden="true">
        <Skeleton filas={5} class="h-11 w-full rounded-[10px]" />
      </div>
    </div>
  );
}

/**
 * Left navigation rail: utility top row, New task, and customizable sections
 * (Inbox, Danil Bots, Proyectos, Tareas, plus registered feature/plugin buttons).
 * Collapses to a persistent 48px icon rail with Kobalte Portal flyouts.
 */
export default function Sidebar(props: SidebarProps) {
  const [creatingAgentIn, setCreatingAgentIn] = createSignal<{ id: string; name: string } | null>(null);
  const [creatingProject, setCreatingProject] = createSignal(false);
  const [localProjects, setLocalProjects] = createSignal<WorkspaceProjectItem[]>([]);
  const [localSelectedProject, setLocalSelectedProject] = createSignal<string | null>(null);
  const [desplegado, setDesplegado] = createSignal(false);
  const apartarSemaforo = needsTrafficLightPadding(() => true, createFullscreen());
  const visibleSections = createMemo(() => resolvedRailSections().filter((section) => section.visible));

  // Expanding the rail closes the collapsed tasks flyout.
  createEffect(
    on(
      () => props.collapsed,
      (c) => {
        if (!c) setDesplegado(false);
      },
    ),
  );

  // Reset local placeholder workspace projects when switching workspaces.
  createEffect(
    on(
      () => props.viewKey,
      () => {
        setLocalProjects([]);
        setLocalSelectedProject(null);
      },
      { defer: true },
    ),
  );

  const tareas = createTareasDelRiel(props);
  const { vista, cambiarVista, nombreDe, todas, grupos, hayCarpetasVacias } = tareas;
  const { carpetaActual, agentesDelDock, carpetasDelAgente, rosterListo, filtro } = createDockDelRiel(props, tareas);
  const nombreDeAgente = (name: string) => {
    const lower = name.toLowerCase();
    return agentesDelDock().find((a) => a.name.toLowerCase() === lower)?.displayName?.trim() || name;
  };
  const iconoDeAgente = (name: string) => {
    const lower = name.toLowerCase();
    return agentesDelDock().find((a) => a.name.toLowerCase() === lower)?.icon ?? null;
  };
  const { FilaDeClon, Grupo } = createFilas(props, tareas, {
    setDesplegado,
    setCreatingAgentIn,
    agentName: nombreDeAgente,
    iconOf: iconoDeAgente,
  });

  const workspaceProjects = () => props.workspaceProjects ?? localProjects();
  const selectedWorkspaceProject = () => props.selectedWorkspaceProject ?? localSelectedProject();
  const selectWorkspaceProject = (id: string) => {
    if (props.onSelectWorkspaceProject) props.onSelectWorkspaceProject(id);
    else setLocalSelectedProject((prev) => (prev === id ? null : id));
  };
  const saveWorkspaceProject = (input: CreateWorkspaceProjectInput, editId?: string) => {
    if (editId) {
      if (props.onUpdateWorkspaceProject) {
        void props.onUpdateWorkspaceProject(editId, input);
        return;
      }
      setLocalProjects((prev) =>
        prev.map((item) =>
          item.id === editId
            ? {
                ...item,
                name: input.name,
                icon: normalizeProjectIcon(input.icon),
                color: normalizeProjectColor(input.color),
                iconImage: normalizeProjectIconImage(input.iconImage),
                folderIds: input.folderIds,
              }
            : item,
        ),
      );
      return;
    }
    if (props.onCreateWorkspaceProject) {
      void props.onCreateWorkspaceProject(input);
      return;
    }
    const id = `proj-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setLocalProjects((prev) => [
      ...prev,
      {
        id,
        name: input.name,
        icon: normalizeProjectIcon(input.icon ?? DEFAULT_PROJECT_ICON),
        color: normalizeProjectColor(input.color ?? DEFAULT_PROJECT_COLOR),
        iconImage: normalizeProjectIconImage(input.iconImage),
        folderIds: input.folderIds,
        taskIds: [],
      },
    ]);
    setLocalSelectedProject(id);
  };
  const projectDialogOpen = () => creatingProject() || Boolean(props.editingWorkspaceProject);
  const closeProjectDialog = () => {
    setCreatingProject(false);
    props.onCloseEditWorkspaceProject?.();
  };

  const botsProps: AgentDockProps = {
    get agents() { return agentesDelDock(); },
    get selected() { return vista().agent; },
    foldersOf: carpetasDelAgente,
    get currentFolder() { return carpetaActual(); },
    get currentFolderName() { return carpetaActual() ? nombreDe(carpetaActual()!) ?? null : null; },
    get loading() { return !rosterListo(); },
    onTalk: props.onHablarCon,
    onShowTasks: (agent) => cambiarVista({ ...vista(), agent }),
    onProfile: props.onAgentProfile,
    onSeeAll: () => props.onSettings("agentes"),
    onNewAgent: () => setCreatingAgentIn({ id: carpetaActual() ?? "", name: "" }),
  };

  const sesionesCargadas = () =>
    props.sessionsReady ?? ("" in props.sessions && props.projects.every((p) => p.id in props.sessions));

  const nuevaTarea = () => {
    props.onNew();
    setDesplegado(false);
  };

  const Lista = () => (
    <div data-sidebar-tasks class="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1 rounded-[14px]">
      <Show when={!props.loadingWorkspace} fallback={<SidebarTasksSkeleton />}>
        <Show when={props.clon}>{(c) => <FilaDeClon clon={c()} />}</Show>

        <Show when={sesionesCargadas() && todas().length === 0 && !hayCarpetasVacias() && props.projects.length > 0}>
          <p class="m-0 px-2 pt-1 text-xs text-neutral-500" data-sidebar-empty="">{t("shell.sidebar.empty")}</p>
        </Show>

        <Show when={todas().length > 0 && grupos().every((g) => g.tasks.length === 0)}>
          <p class="m-0 px-2 pt-1 text-xs text-neutral-500" data-sidebar-filtered-empty="">{t("shell.sidebar.filter_empty")}</p>
        </Show>

        <KeyedList each={grupos()} by={groupKey}>{(g) => <Grupo grupo={g()} />}</KeyedList>
      </Show>
    </div>
  );

  return (
    <div class="relative z-40 h-full min-h-0 w-full min-w-0 overflow-hidden">
      <Show when={creatingAgentIn()}>
        {(project) => (
          <LazyPart>
            <NewAgent
              abierto
              onAbrir={(open) => { if (!open) setCreatingAgentIn(null); }}
              project={project().id}
              modelos={props.modelos}
              createFreeRouterConsent={props.createFreeRouterConsent}
              onCreado={() => setCreatingAgentIn(null)}
            />
          </LazyPart>
        )}
      </Show>

      <Show when={projectDialogOpen()}>
        <LazyPart>
          <NewWorkspaceProjectDialog
            open
            folders={props.projects}
            project={props.editingWorkspaceProject ?? null}
            onClose={closeProjectDialog}
            onSave={saveWorkspaceProject}
          />
        </LazyPart>
      </Show>

      <SidebarShell
        state={props.collapsed ? "collapsed" : "expanded"}
        class="h-full w-full min-w-0 grid-rows-[minmax(0,1fr)]"
        aria-label={t("shell.sidebar.label")}
      >
        <Show
          when={!props.collapsed}
          fallback={
            <Suspense fallback={<div class="h-full w-12" />}>
              <CollapsedSidebarRail
                trafficLightPad={apartarSemaforo()}
                sections={visibleSections()}
                searchOpen={Boolean(props.searchOpen)}
                onToggle={props.onToggle}
                onSearch={() => props.onSearch?.()}
                onNewTask={nuevaTarea}
                inboxActive={Boolean(props.inboxActive)}
                inboxUnread={props.inboxUnread ?? 0}
                onShowInbox={() => props.onShowInbox?.()}
                botsProps={botsProps}
                workspaceProjects={workspaceProjects()}
                selectedWorkspaceProject={selectedWorkspaceProject()}
                onSelectWorkspaceProject={selectWorkspaceProject}
                onNewWorkspaceProject={() => setCreatingProject(true)}
                tasksOpen={desplegado}
                setTasksOpen={setDesplegado}
                hasCurrentTask={Boolean(props.current)}
                filter={filtro}
                projects={props.projects}
                onNewChat={() => props.onNuevaTareaEn("")}
                onNewTaskIn={(id) => props.onNuevaTareaEn(id)}
                onAddWorkdir={(mode) => props.onAddWorkdir?.(mode)}
                renderTaskList={() => <Lista />}
              />
            </Suspense>
          }
        >
          <SidebarContent class="gap-0 px-0 pt-0 pb-0">
            {/* Compact top utility row: workspace title + Customize sidebar + Global Search (⌘K) + Collapse toggle (⌘B) */}
            <div
              data-sidebar-header=""
              data-tauri-drag-region=""
              onDblClick={toggleMaximizeFromHeader}
              class={cn(
                "flex h-[38px] shrink-0 items-center gap-0.5 pr-2",
                apartarSemaforo() ? "pl-[38px]" : "pl-2.5",
              )}
            >
              <span
                data-workspace-name=""
                class="min-w-0 flex-1 truncate text-ui font-semibold text-neutral-950"
                title={props.workspaceName ?? undefined}
              >
                {props.workspaceName || t("shell.directory.unnamed")}
              </span>
              {props.sidebarExtra}
              <RailOrganizerMenu />
              <BotonConAtajo
                variant="ghost"
                size="icon"
                class="size-7 shrink-0 text-neutral-500"
                data-global-search-open=""
                aria-expanded={Boolean(props.searchOpen)}
                aria-label={t("search.open")}
                accion="search"
                etiqueta={t("search.open")}
                onClick={() => props.onSearch?.()}
              >
                <Search size={15} aria-hidden="true" />
              </BotonConAtajo>
              <BotonConAtajo
                variant="ghost"
                size="icon"
                class="size-7 shrink-0 text-neutral-500"
                onClick={props.onToggle}
                aria-pressed={!props.collapsed}
                aria-label={t("shell.sidebar.hide")}
                accion="sidebar"
                etiqueta={t("shell.sidebar.hide")}
              >
                <PanelLeftClose size={15} aria-hidden="true" />
              </BotonConAtajo>
            </div>

            {/* Fixed New task button above customizable rail sections */}
            <div class="shrink-0 px-2 pb-1.5">
              <SidebarMenu>
                <SidebarMenuItem class="@container flex min-w-0 items-center gap-1.5">
                  <SidebarMenuButton
                    data-sidebar-new-task=""
                    class="min-w-0 flex-1 bg-surface-muted font-medium text-neutral-700 hover:bg-neutral-200 hover:text-neutral-950"
                    aria-keyshortcuts={ariaDeAtajo("newTask")}
                    aria-label={t("shell.sidebar.new_task")}
                    onClick={nuevaTarea}
                  >
                    <SquarePen size={14} aria-hidden="true" />
                    <span>{t("shell.sidebar.new_task")}</span>
                    <TeclaDeAtajo accion="newTask" />
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </div>

            {/* Un solo viewport: agentes, proyectos y tareas se desplazan juntos.
                El arrastre de tareas usa este mismo contenedor para el autoscroll. */}
            <div class="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto" data-arrastre-scroll="">
              <SidebarSections
                sections={visibleSections()}
                inboxActive={Boolean(props.inboxActive)}
                inboxUnread={props.inboxUnread ?? 0}
                onShowInbox={() => props.onShowInbox?.()}
                botsProps={botsProps}
                workspaceProjects={workspaceProjects()}
                selectedWorkspaceProject={selectedWorkspaceProject()}
                onSelectWorkspaceProject={selectWorkspaceProject}
                onNewWorkspaceProject={() => setCreatingProject(true)}
                filter={filtro}
                projects={props.projects}
                onNewChat={() => props.onNuevaTareaEn("")}
                onNewTaskIn={(id) => props.onNuevaTareaEn(id)}
                onAddWorkdir={(mode) => props.onAddWorkdir?.(mode)}
                onAfterPluginActivate={() => setDesplegado(false)}
                renderTaskList={() => <Lista />}
              />
            </div>
          </SidebarContent>
        </Show>
      </SidebarShell>

      <Show when={tareaEnVuelo()}>
        {(enVuelo) => (
          <div
            aria-hidden="true"
            class="pointer-events-none fixed z-[90] max-w-64 truncate rounded-md border border-border bg-surface-raised px-2 py-1 text-xs text-neutral-950 shadow-md"
            style={{
              left: `${puntoDelArrastre().x + 12}px`,
              top: `${puntoDelArrastre().y + 10}px`,
            }}
          >
            {enVuelo().titulo}
          </div>
        )}
      </Show>
    </div>
  );
}
