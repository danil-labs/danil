import Inbox from "lucide-solid/icons/inbox";
import Megaphone from "lucide-solid/icons/megaphone";
import Package from "lucide-solid/icons/package";
import Plus from "lucide-solid/icons/plus";
import Search from "lucide-solid/icons/search";
import { lazy, Match, Show, Suspense, Switch, type Accessor, type JSX, type Setter } from "solid-js";
import { KeyedList } from "../../../ui/src/KeyedList";
import { t } from "../../../ui/src/lib/i18n";
import { sharedLazy } from "../../../ui/src/lib/sharedLazy";
import type { Project } from "../../../ui/src/lib/model";
import { cn } from "../../../ui/src/lib/utils";
import type { AddWorkdirMode } from "../../../ui/src/lib/workdirKind";
import { Pressable } from "../../../ui/src/Pressable";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "../../../ui/src/sidebar";
import { AgentCollapsedStrip } from "./AgentCollapsedStrip";
import type { AgentDockProps } from "./AgentDock";
import { ProjectsSection, type WorkspaceProjectItem } from "./ProjectsSection";
import {
  CORE_RAIL_SECTION_IDS,
  resetRailLayout,
  toggleRailSectionCollapsed,
  type ResolvedRailSection,
} from "./rail-layout";
import { RailSection } from "./RailSection";
import { TasksFilterMenu, type SidebarFilterProps } from "./SidebarFilter";

// Fuera de la carga inicial: los Danil Agents y el menú `+` llegan en segundo plano.
const AgentDock = lazy(() => import("./AgentDock"));
const TasksAddMenu = sharedLazy(
  () => import("./TasksAddMenu"),
  (props: { class?: string }) => (
    <span aria-hidden="true" class={cn("grid size-6 shrink-0 place-items-center text-neutral-500", props.class)}>
      <Plus size={16} aria-hidden="true" />
    </span>
  ),
);

export const RAIL_PRIMARY_BUTTON_CLASS =
  "h-9 min-h-9 grid-cols-[16px_minmax(0,1fr)_auto] gap-2.5 rounded-md pl-2.5 pr-2.5 text-sm font-medium text-neutral-700 hover:text-neutral-950";

/**
 * Expanded left-rail sections in their user-configured order:
 * Inbox, Danil Agents, Proyectos, Tareas, and registered feature/plugin buttons or sections.
 */
export function SidebarSections(props: {
  sections: ResolvedRailSection[];
  inboxActive: boolean;
  inboxUnread: number;
  onShowInbox: () => void;
  inventoryActive: boolean;
  onShowInventory: () => void;
  campaignsActive: boolean;
  onShowCampaigns: () => void;
  botsProps: AgentDockProps;
  workspaceId?: string | null;
  agentSearchOpen: Accessor<boolean>;
  setAgentSearchOpen: Setter<boolean>;
  workspaceProjects: WorkspaceProjectItem[];
  workspaceProjectsLoading?: boolean;
  workspaceProjectsReserved?: number;
  selectedWorkspaceProject: string | null;
  onSelectWorkspaceProject: (id: string) => void;
  onConfigureWorkspaceProject?: (id: string) => void;
  onArchiveWorkspaceProject?: (id: string) => void | Promise<void>;
  onNewWorkspaceProject: () => void;
  filter: SidebarFilterProps;
  projects: Project[];
  onNewChat: () => void;
  onNewTaskIn: (projectId: string) => void;
  onAddWorkdir: (mode: AddWorkdirMode) => void;
  onAfterPluginActivate: () => void;
  renderTaskList: () => JSX.Element;
}) {
  return (
    <Show
      when={props.sections.length > 0}
      fallback={
        <div
          class="mx-2 mt-2 flex flex-col items-start gap-2 rounded-lg border border-border bg-surface px-3 py-3 text-caption text-neutral-500"
          data-rail-all-hidden=""
        >
          <p class="m-0">{t("shell.rail_organizer.all_hidden")}</p>
          <Pressable
            class="rounded-md bg-neutral-200 px-2 py-1 text-caption font-medium text-neutral-950 hover:bg-neutral-300 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-primary"
            onClick={() => resetRailLayout()}
          >
            {t("shell.rail_organizer.show_all")}
          </Pressable>
        </div>
      }
    >
      <KeyedList each={props.sections} by={(section) => section.id}>
        {(section) => (
          <Switch>
            <Match when={section().id === CORE_RAIL_SECTION_IDS.INBOX}>
              <div class="shrink-0 px-2" data-rail-section={section().id}>
                <SidebarMenu>
                  <SidebarMenuItem>
                    <SidebarMenuButton
                      data-sidebar-inbox=""
                      isActive={props.inboxActive}
                      selectionMark={false}
                      class={RAIL_PRIMARY_BUTTON_CLASS}
                      aria-current={props.inboxActive ? "page" : undefined}
                      onClick={() => props.onShowInbox()}
                    >
                      <Inbox size={16} aria-hidden="true" />
                      <span>{t("shell.sidebar.inbox")}</span>
                      <Show when={props.inboxUnread > 0}>
                        <span
                          data-inbox-unread=""
                          class="ui-sidebar-menu-badge inline-flex min-w-[18px] items-center justify-center rounded-full bg-neutral-200 px-1.5 text-2xs font-semibold text-neutral-950 tabular-nums"
                        >
                          {props.inboxUnread}
                        </span>
                      </Show>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                </SidebarMenu>
              </div>
            </Match>

            <Match when={section().id === CORE_RAIL_SECTION_IDS.INVENTORY}>
              <div class="shrink-0 px-2" data-rail-section={section().id}>
                <SidebarMenu>
                  <SidebarMenuItem>
                    <SidebarMenuButton
                      data-sidebar-inventory=""
                      isActive={props.inventoryActive}
                      selectionMark={false}
                      class={RAIL_PRIMARY_BUTTON_CLASS}
                      aria-current={props.inventoryActive ? "page" : undefined}
                      onClick={() => props.onShowInventory()}
                    >
                      <Package size={16} aria-hidden="true" />
                      <span>{t("shell.sidebar.inventory")}</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                </SidebarMenu>
              </div>
            </Match>

            <Match when={section().id === CORE_RAIL_SECTION_IDS.CAMPAIGNS}>
              <div class="shrink-0 px-2" data-rail-section={section().id}>
                <SidebarMenu>
                  <SidebarMenuItem>
                    <SidebarMenuButton
                      data-sidebar-campaigns=""
                      isActive={props.campaignsActive}
                      selectionMark={false}
                      class={RAIL_PRIMARY_BUTTON_CLASS}
                      aria-current={props.campaignsActive ? "page" : undefined}
                      onClick={() => props.onShowCampaigns()}
                    >
                      <Megaphone size={16} aria-hidden="true" />
                      <span>{t("shell.sidebar.campaigns")}</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                </SidebarMenu>
              </div>
            </Match>

            <Match when={section().id === CORE_RAIL_SECTION_IDS.AGENTS}>
              <RailSection
                id={section().id}
                title={section().descriptor.label()}
                role="group"
                collapsed={section().collapsed}
                onToggle={() => toggleRailSectionCollapsed(section().id)}
                dataSidebarBots
                headerDataDock
                actions={
                  <div class="flex shrink-0 items-center gap-1">
                    <Show
                      when={section().collapsed}
                      fallback={
                        <Pressable
                          class={cn(
                            "relative grid size-6 shrink-0 place-items-center rounded-md border-0 p-0 text-neutral-500 transition-colors hover:bg-neutral-200 hover:text-neutral-950 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-primary",
                            props.agentSearchOpen() ? "bg-neutral-200 text-neutral-950" : "bg-transparent",
                          )}
                          aria-label={t("chat.search.placeholder")}
                          aria-pressed={props.agentSearchOpen()}
                          title={t("chat.search.placeholder")}
                          onClick={() => props.setAgentSearchOpen((open) => !open)}
                        >
                          <Search size={13} aria-hidden="true" />
                        </Pressable>
                      }
                    >
                      <AgentCollapsedStrip
                        agents={props.botsProps.agents}
                        foldersOf={props.botsProps.foldersOf}
                        currentFolder={props.botsProps.currentFolder}
                        workspaceId={props.workspaceId}
                        loading={props.botsProps.loading}
                        onTalk={props.botsProps.onTalk}
                        onOpenInboxAgent={props.botsProps.onOpenInboxAgent}
                      />
                    </Show>
                    <Pressable
                      class="relative grid size-6 shrink-0 place-items-center border-0 bg-transparent p-0 text-neutral-500 transition-colors hover:bg-transparent hover:text-neutral-950 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-30"
                      data-new-danil-bot=""
                      aria-label={t("projects.agents.new_open")}
                      title={t("projects.agents.new_open")}
                      disabled={!props.botsProps.onNewAgent}
                      onClick={() => props.botsProps.onNewAgent?.()}
                    >
                      <Plus size={16} aria-hidden="true" />
                    </Pressable>
                  </div>
                }
              >
                <Suspense fallback={null}>
                  <AgentDock embedded searchOpen={props.agentSearchOpen()} {...props.botsProps} />
                </Suspense>
              </RailSection>
            </Match>

            <Match when={section().id === CORE_RAIL_SECTION_IDS.PROJECTS}>
              <RailSection
                id={section().id}
                title={section().descriptor.label()}
                collapsed={section().collapsed}
                onToggle={() => toggleRailSectionCollapsed(section().id)}
                dataSidebarProjects
                actions={
                  <Pressable
                    class="relative grid size-6 shrink-0 place-items-center border-0 bg-transparent p-0 text-neutral-500 transition-colors hover:bg-transparent hover:text-neutral-950 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-primary"
                    data-new-workspace-project=""
                    aria-label={t("shell.sidebar.projects_new")}
                    title={t("shell.sidebar.projects_new")}
                    onClick={() => props.onNewWorkspaceProject()}
                  >
                    <Plus size={16} aria-hidden="true" />
                  </Pressable>
                }
              >
                <ProjectsSection
                  projects={props.workspaceProjects}
                  loading={props.workspaceProjectsLoading}
                  reservedCount={props.workspaceProjectsReserved}
                  selectedId={props.selectedWorkspaceProject}
                  onSelect={props.onSelectWorkspaceProject}
                  onConfigure={props.onConfigureWorkspaceProject}
                  onArchive={props.onArchiveWorkspaceProject}
                />
              </RailSection>
            </Match>

            <Match when={section().id === CORE_RAIL_SECTION_IDS.TASKS}>
              <RailSection
                id={section().id}
                title={section().descriptor.label()}
                collapsed={section().collapsed}
                onToggle={() => toggleRailSectionCollapsed(section().id)}
                dataSidebarTasksSection
                headerDataTasks
                actions={
                  <>
                    <TasksFilterMenu {...props.filter} />
                    <TasksAddMenu
                      projects={props.projects}
                      onNewChat={props.onNewChat}
                      onNewTaskIn={props.onNewTaskIn}
                      onAddWorkdir={props.onAddWorkdir}
                    />
                  </>
                }
              >
                <div class="min-w-0 px-2 pb-2">{props.renderTaskList()}</div>
              </RailSection>
            </Match>

            <Match when={section().descriptor.kind === "button" && section().descriptor.onActivate}>
              {(activate) => (
                <div class="shrink-0 px-2" data-rail-section={section().id}>
                  <SidebarMenu>
                    <SidebarMenuItem>
                      <SidebarMenuButton
                        isActive={section().descriptor.isActive?.()}
                        selectionMark={false}
                        aria-label={section().descriptor.label()}
                        data-rail-button={section().id}
                        class={RAIL_PRIMARY_BUTTON_CLASS}
                        onClick={() => {
                          activate()();
                          props.onAfterPluginActivate();
                        }}
                      >
                        <Show when={section().descriptor.renderIcon}>{(icon) => icon()()}</Show>
                        <span class="truncate">{section().descriptor.label()}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  </SidebarMenu>
                </div>
              )}
            </Match>

            <Match when={section().descriptor.render}>
              {(renderPlugin) => (
                <RailSection
                  id={section().id}
                  title={section().descriptor.label()}
                  collapsed={section().collapsed}
                  onToggle={() => toggleRailSectionCollapsed(section().id)}
                  actions={section().descriptor.renderActions?.()}
                  class="mt-1 border-t border-border pt-1.5"
                >
                  <div class="min-w-0 px-2 pb-1">{renderPlugin()()}</div>
                </RailSection>
              )}
            </Match>
          </Switch>
        )}
      </KeyedList>
    </Show>
  );
}
