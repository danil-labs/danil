import Search from "lucide-solid/icons/search";
import SlidersHorizontal from "lucide-solid/icons/sliders-horizontal";
import SquarePen from "lucide-solid/icons/square-pen";
import { createEffect, createMemo, createSignal, on, type Setter, Show } from "solid-js";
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
import { readBootProjectsCount } from "../../../session/src/rail-boot-hints";
import { CORE_RAIL_SECTION_IDS, resolvedRailSections, setRailSectionCollapsed } from "./rail-layout";
import { CoreToolsRow } from "./CoreToolsRow";
import { createDockDelRiel } from "./sidebar-dock";
import { createTareasDelRiel } from "./sidebar-groups";
import { createFilas, type SidebarProps } from "./sidebar-rows";
import { RAIL_PRIMARY_BUTTON_CLASS, SidebarSections } from "./SidebarSections";
import { sharedLazy } from "../../../ui/src/lib/sharedLazy";

export { createSidebar } from "./sidebar-state";

const RailOrganizerMenu = sharedLazy(
  async () => ({ default: (await import("./RailOrganizerMenu")).RailOrganizerMenu }),
  () => (
    <span aria-hidden="true" class="grid size-7 shrink-0 place-items-center text-neutral-500">
      <SlidersHorizontal size={15} aria-hidden="true" />
    </span>
  ),
);

const NewAgent = retryableLazy(() => import("../../../features/projects/src/screens/NewAgent"));

// Fuera de la carga inicial: el alta de proyecto llega bajo demanda.
const NewWorkspaceProjectDialog = retryableLazy(() => import("./NewWorkspaceProjectDialog"));

/**
 * Left navigation rail: utility top row, New task, and customizable sections
 * (Plugins from manifests, Danil Bots, Proyectos, Tareas, plus registered feature buttons).
 * Collapses completely to 0px while WorkspaceColumn keeps the expand trigger.
 */
export default function Sidebar(props: SidebarProps) {
  const [creatingAgentIn, setCreatingAgentIn] = createSignal<{ id: string; name: string } | null>(null);
  const [agentSearchOpen, setAgentSearchOpen] = createSignal(false);
  const [creatingProject, setCreatingProject] = createSignal(false);
  const [localEditingProjectId, setLocalEditingProjectId] = createSignal<string | null>(null);
  const [localProjects, setLocalProjects] = createSignal<WorkspaceProjectItem[]>([]);
  const [localSelectedProject, setLocalSelectedProject] = createSignal<string | null>(null);
  const apartarSemaforo = needsTrafficLightPadding(() => true, createFullscreen());
  const visibleSections = createMemo(() => resolvedRailSections().filter((section) => section.visible && !props.hiddenSections?.includes(section.id)));
  const noopSetDesplegado = ((value: boolean | ((prev: boolean) => boolean)) =>
    typeof value === "function" ? value(false) : value) as Setter<boolean>;

  // Reset local placeholder workspace projects when switching workspaces.
  createEffect(
    on(
      () => props.viewKey,
      () => {
        setLocalProjects([]);
        setLocalSelectedProject(null);
        setLocalEditingProjectId(null);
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
    setDesplegado: noopSetDesplegado,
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
  const configureWorkspaceProject = (id: string) => {
    if (props.onConfigureWorkspaceProject) props.onConfigureWorkspaceProject(id);
    else setLocalEditingProjectId(id);
  };
  const archiveWorkspaceProject = (id: string) => {
    if (props.onArchiveWorkspaceProject) {
      void props.onArchiveWorkspaceProject(id);
      return;
    }
    setLocalProjects((prev) => prev.filter((item) => item.id !== id));
    if (localSelectedProject() === id) setLocalSelectedProject(null);
    if (localEditingProjectId() === id) setLocalEditingProjectId(null);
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
                ...(input.machineId !== undefined ? { machineId: input.machineId } : {}),
              }
            : item,
        ),
      );
      return;
    }
    setRailSectionCollapsed(CORE_RAIL_SECTION_IDS.PROJECTS, false);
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
        ...(input.machineId ? { machineId: input.machineId } : {}),
        taskIds: [],
      },
    ]);
    setLocalSelectedProject(id);
  };
  const editingProject = () =>
    props.editingWorkspaceProject ??
    (localEditingProjectId()
      ? (workspaceProjects().find((item) => item.id === localEditingProjectId()) ?? null)
      : null);
  const projectDialogOpen = () => creatingProject() || Boolean(editingProject());
  const closeProjectDialog = () => {
    setCreatingProject(false);
    setLocalEditingProjectId(null);
    props.onCloseEditWorkspaceProject?.();
  };

  const botsProps: AgentDockProps = {
    get agents() { return agentesDelDock(); },
    get selected() { return vista().agent; },
    get selectedInboxAgentId() { return props.selectedInboxAgentId ?? null; },
    foldersOf: carpetasDelAgente,
    get currentFolder() { return carpetaActual(); },
    get currentFolderName() { return carpetaActual() ? nombreDe(carpetaActual()!) ?? null : null; },
    get loading() { return !rosterListo(); },
    onTalk: props.onHablarCon,
    onOpenInboxAgent: props.onOpenInboxAgent,
    onShowTasks: (agent) => cambiarVista({ ...vista(), agent }),
    onProfile: props.onAgentProfile,
    onSeeAll: () => props.onSettings("agentes"),
    onNewAgent: () => setCreatingAgentIn({ id: carpetaActual() ?? "", name: "" }),
  };

  const sesionesCargadas = () =>
    props.sessionsReady ?? ("" in props.sessions && props.projects.every((p) => p.id in props.sessions));
  const tareasListas = () => sesionesCargadas() || (Boolean(props.cachedTasks) && todas().length > 0);
  const [tareasReveladas, setTareasReveladas] = createSignal(tareasListas());
  createEffect(
    on(
      () => props.viewKey,
      () => {
        setTareasReveladas(tareasListas());
      },
      { defer: true },
    ),
  );
  createEffect(() => {
    if (!tareasReveladas() && tareasListas()) {
      setTareasReveladas(true);
    }
  });

  const nuevaTarea = () => {
    props.onNew();
  };

  const Lista = () => (
    <div data-sidebar-tasks class="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1 rounded-[14px]">
      <Show when={!props.loadingWorkspace}>
        <Show when={props.clon}>{(c) => <FilaDeClon clon={c()} />}</Show>
        <Show when={tareasReveladas()}>
          <div class="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1 motion-safe:animate-fade-in">
            <Show when={sesionesCargadas() && todas().length === 0 && !hayCarpetasVacias()}>
              <p class="m-0 px-2.5 pt-1 text-xs text-neutral-500 motion-safe:animate-fade-in" data-sidebar-empty="">{t("shell.sidebar.empty")}</p>
            </Show>

            <Show when={todas().length > 0 && grupos().every((g) => g.tasks.length === 0)}>
              <p class="m-0 px-2.5 pt-1 text-xs text-neutral-500 motion-safe:animate-fade-in" data-sidebar-filtered-empty="">{t("shell.sidebar.filter_empty")}</p>
            </Show>

            <KeyedList each={grupos()} by={groupKey}>{(g) => <Grupo grupo={g()} />}</KeyedList>
          </div>
        </Show>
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
            workspace={props.workspace ?? null}
            folders={props.projects}
            project={editingProject()}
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
        <Show when={!props.collapsed}>
          <SidebarContent class="gap-0 px-0 pt-0 pb-0">
            {/* Compact top utility row: workspace title + Customize sidebar + Global Search (⌘K) + Collapse toggle (⌘B) */}
            <div
              data-sidebar-header=""
              data-tauri-drag-region=""
              onDblClick={toggleMaximizeFromHeader}
              class={cn(
                "flex min-h-[38px] shrink-0 items-center gap-0.5 pr-3",
                apartarSemaforo() ? "pl-[38px]" : "pl-[18px]",
              )}
            >
              <div class="grid min-w-0 flex-1 py-1 leading-tight">
                <span
                  data-workspace-name=""
                  class="truncate text-ui font-semibold text-neutral-950"
                  title={props.workspaceName ?? undefined}
                >
                  <Show when={props.workspaceName?.trim()} keyed>
                    {(name) => <span class="motion-safe:animate-fade-in">{name}</span>}
                  </Show>
                </span>
                <Show when={props.organizationLabel?.trim()} keyed>
                  {(org) => (
                    <span
                      data-active-organization=""
                      class="truncate text-2xs font-medium text-neutral-500"
                      title={org}
                    >
                      {org}
                    </span>
                  )}
                </Show>
              </div>
              {props.sidebarExtra}
              <RailOrganizerMenu hidden={props.hiddenSections} />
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
            </div>

            {/* Un solo viewport: Nueva tarea, secciones y tareas se desplazan juntos.
                El arrastre de tareas usa este mismo contenedor para el autoscroll. */}
            <div class="flex min-h-0 min-w-0 flex-1 flex-col gap-1 overflow-x-hidden overflow-y-auto pt-1 pb-4" data-arrastre-scroll="">
              <div class="shrink-0 px-2">
                <SidebarMenu>
                  <SidebarMenuItem class="@container flex min-w-0 items-center gap-1.5">
                    <SidebarMenuButton
                      data-sidebar-new-task=""
                      selectionMark={false}
                      class={cn(RAIL_PRIMARY_BUTTON_CLASS, "group/new-task min-w-0 flex-1 bg-surface-muted hover:bg-neutral-200")}
                      aria-keyshortcuts={ariaDeAtajo("newTask")}
                      aria-label={t("shell.sidebar.new_task")}
                      onClick={nuevaTarea}
                    >
                      <SquarePen size={16} aria-hidden="true" />
                      <span class="truncate">{t("shell.sidebar.new_task")}</span>
                      <TeclaDeAtajo
                        accion="newTask"
                        class="border-border/70 text-[11px] text-neutral-500 opacity-0 transition-opacity duration-150 group-hover/new-task:opacity-100 group-focus-visible/new-task:opacity-100"
                      />
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                </SidebarMenu>
              </div>
              <CoreToolsRow active={props.activeCoreView ?? null} onOpenTerminal={props.onOpenTerminal} onOpenBrowser={props.onOpenBrowser} />
              <SidebarSections
                sections={visibleSections()}
                pluginRailItems={props.pluginRailItems ?? []}
                isPluginRailActive={(item) => props.isPluginRailActive?.(item) ?? false}
                pluginRailBadge={(item) => props.pluginRailBadge?.(item) ?? 0}
                onOpenPluginRailItem={(item) => props.onOpenPluginRailItem?.(item)}
                botsProps={botsProps}
                workspaceId={props.workspace}
                agentSearchOpen={agentSearchOpen}
                setAgentSearchOpen={setAgentSearchOpen}
                workspaceProjects={workspaceProjects()}
                workspaceProjectsLoading={Boolean(props.workspaceProjectsLoading)}
                workspaceProjectsReserved={readBootProjectsCount(props.workspace)}
                selectedWorkspaceProject={selectedWorkspaceProject()}
                onSelectWorkspaceProject={selectWorkspaceProject}
                onConfigureWorkspaceProject={configureWorkspaceProject}
                onArchiveWorkspaceProject={archiveWorkspaceProject}
                onNewWorkspaceProject={() => setCreatingProject(true)}
                filter={filtro}
                projects={props.projects}
                onNewChat={() => props.onNuevaTareaEn("")}
                onNewTaskIn={(id) => props.onNuevaTareaEn(id)}
                onAddWorkdir={(mode) => props.onAddWorkdir?.(mode)}
                onAfterPluginActivate={() => {}}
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
