import History from "lucide-solid/icons/history";
import Inbox from "lucide-solid/icons/inbox";
import PanelLeftOpen from "lucide-solid/icons/panel-left-open";
import Search from "lucide-solid/icons/search";
import SquarePen from "lucide-solid/icons/square-pen";
import { type Accessor, type JSX, Match, type Setter, Show, Switch } from "solid-js";
import { toggleMaximizeFromHeader } from "../../../host/src/window";
import { KeyedList } from "../../../ui/src/KeyedList";
import { t } from "../../../ui/src/lib/i18n";
import type { Project } from "../../../ui/src/lib/model";
import { ariaDeAtajo } from "../../../ui/src/lib/shortcuts";
import type { AddWorkdirMode } from "../../../ui/src/lib/workdirKind";
import { Popover, PopoverContent, PopoverTrigger } from "../../../ui/src/Popover";
import { SignalDot } from "../../../ui/src/SignalDot";
import { RETARDO_TOOLTIP, TooltipContent, TooltipRoot, TooltipTrigger } from "../../../ui/src/Tooltip";
import { type AgentDockProps, DanilBotsFlyout } from "./AgentDock";
import { ProjectsFlyout, type WorkspaceProjectItem } from "./ProjectsSection";
import { CORE_RAIL_SECTION_IDS, type ResolvedRailSection } from "./rail-layout";
import { TasksFilterMenu, type SidebarFilterProps } from "./SidebarFilter";
import TasksAddMenu from "./TasksAddMenu";

const TRIGGER = "marca-seleccion relative grid size-[34px] shrink-0 place-items-center rounded-md text-neutral-500 outline-none hover:bg-neutral-200 hover:text-neutral-950 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-primary data-[active=true]:bg-neutral-200 data-[active=true]:text-neutral-950 data-[expanded]:bg-neutral-200 data-[expanded]:text-neutral-950";

/** Persistent 48px collapsed left rail with centered 34x34px icon triggers, Tooltips, and Kobalte Portal flyouts. */
export default function CollapsedSidebarRail(props: {
  trafficLightPad: boolean;
  sections: ResolvedRailSection[];
  searchOpen: boolean;
  onToggle: () => void;
  onSearch: () => void;
  onNewTask: () => void;
  inboxActive: boolean;
  inboxUnread: number;
  onShowInbox: () => void;
  botsProps: AgentDockProps;
  workspaceProjects: WorkspaceProjectItem[];
  selectedWorkspaceProject: string | null;
  onSelectWorkspaceProject: (id: string) => void;
  onNewWorkspaceProject: () => void;
  tasksOpen: Accessor<boolean>;
  setTasksOpen: Setter<boolean>;
  hasCurrentTask: boolean;
  filter: SidebarFilterProps;
  projects: Project[];
  onNewChat: () => void;
  onNewTaskIn: (projectId: string) => void;
  onAddWorkdir: (mode: AddWorkdirMode) => void;
  renderTaskList: () => JSX.Element;
}) {
  return (
    <div
      data-collapsed-rail=""
      class="flex h-full min-h-0 w-12 flex-col items-center overflow-hidden"
    >
      <Show when={props.trafficLightPad}>
        <div
          class="h-[38px] w-full shrink-0"
          data-tauri-drag-region=""
          data-traffic-light-pad=""
          onDblClick={toggleMaximizeFromHeader}
        />
      </Show>

      <div
        data-sidebar-header=""
        data-tauri-drag-region=""
        onDblClick={toggleMaximizeFromHeader}
        class="flex shrink-0 flex-col items-center gap-1 pt-2 pb-1.5"
      >
        <TooltipRoot openDelay={RETARDO_TOOLTIP} placement="right" gutter={8}>
          <TooltipTrigger
            as="button"
            type="button"
            class={TRIGGER}
            aria-pressed={false}
            aria-keyshortcuts={ariaDeAtajo("sidebar")}
            aria-label={t("shell.sidebar.show")}
            onClick={() => props.onToggle()}
          >
            <PanelLeftOpen size={16} aria-hidden="true" />
          </TooltipTrigger>
          <TooltipContent class="whitespace-nowrap">{t("shell.sidebar.show")}</TooltipContent>
        </TooltipRoot>

        <TooltipRoot openDelay={RETARDO_TOOLTIP} placement="right" gutter={8}>
          <TooltipTrigger
            as="button"
            type="button"
            data-global-search-open=""
            class={TRIGGER}
            aria-expanded={props.searchOpen}
            aria-keyshortcuts={ariaDeAtajo("search")}
            aria-label={t("search.open")}
            onClick={() => props.onSearch()}
          >
            <Search size={15} aria-hidden="true" />
          </TooltipTrigger>
          <TooltipContent class="whitespace-nowrap">{t("search.open")}</TooltipContent>
        </TooltipRoot>
      </div>

      <span aria-hidden="true" class="my-1 h-px w-6 shrink-0 bg-border" />

      <div class="flex min-h-0 flex-1 flex-col items-center gap-1.5 pt-1">
        {/* Fixed New task trigger above sections */}
        <TooltipRoot openDelay={RETARDO_TOOLTIP} placement="right" gutter={8}>
          <TooltipTrigger
            as="button"
            type="button"
            data-sidebar-new-task=""
            class={TRIGGER}
            aria-keyshortcuts={ariaDeAtajo("newTask")}
            aria-label={t("shell.sidebar.new_task")}
            onClick={() => props.onNewTask()}
          >
            <SquarePen size={15} aria-hidden="true" />
          </TooltipTrigger>
          <TooltipContent class="whitespace-nowrap">{t("shell.sidebar.new_task")}</TooltipContent>
        </TooltipRoot>

        <KeyedList each={props.sections} by={(section) => section.id}>
          {(section) => (
            <Switch>
              <Match when={section().id === CORE_RAIL_SECTION_IDS.INBOX}>
                <TooltipRoot openDelay={RETARDO_TOOLTIP} placement="right" gutter={8}>
                  <TooltipTrigger
                    as="button"
                    type="button"
                    data-sidebar-inbox=""
                    data-active={props.inboxActive ? "true" : undefined}
                    aria-current={props.inboxActive ? "page" : undefined}
                    aria-label={t("shell.sidebar.inbox")}
                    class={TRIGGER}
                    onClick={() => props.onShowInbox()}
                  >
                    <Inbox size={15} aria-hidden="true" />
                    <Show when={props.inboxUnread > 0}>
                      <span
                        aria-hidden="true"
                        data-inbox-dot=""
                        class="pointer-events-none absolute top-1.5 right-1.5 size-1.5 rounded-full bg-primary"
                      />
                    </Show>
                  </TooltipTrigger>
                  <TooltipContent class="whitespace-nowrap">{t("shell.sidebar.inbox")}</TooltipContent>
                </TooltipRoot>
              </Match>

              <Match when={section().id === CORE_RAIL_SECTION_IDS.AGENTS}>
                <DanilBotsFlyout
                  agents={props.botsProps.agents}
                  selected={props.botsProps.selected}
                  foldersOf={props.botsProps.foldersOf}
                  currentFolder={props.botsProps.currentFolder}
                  currentFolderName={props.botsProps.currentFolderName}
                  loading={props.botsProps.loading}
                  onTalk={props.botsProps.onTalk}
                  onShowTasks={props.botsProps.onShowTasks}
                  onProfile={props.botsProps.onProfile}
                  onSeeAll={props.botsProps.onSeeAll}
                  onNewAgent={props.botsProps.onNewAgent}
                />
              </Match>

              <Match when={section().id === CORE_RAIL_SECTION_IDS.PROJECTS}>
                <ProjectsFlyout
                  projects={props.workspaceProjects}
                  selectedId={props.selectedWorkspaceProject}
                  onSelect={props.onSelectWorkspaceProject}
                  onNew={props.onNewWorkspaceProject}
                />
              </Match>

              <Match when={section().id === CORE_RAIL_SECTION_IDS.TASKS}>
                <Popover open={props.tasksOpen()} onOpenChange={props.setTasksOpen} placement="right-start" gutter={8}>
                  <TooltipRoot openDelay={RETARDO_TOOLTIP} placement="right" gutter={8}>
                    <TooltipTrigger
                      as={PopoverTrigger}
                      type="button"
                      data-sidebar-tasks-trigger=""
                      data-active={props.tasksOpen() ? "true" : undefined}
                      aria-label={t("shell.sidebar.tasks")}
                      class={TRIGGER}
                    >
                      <History size={16} aria-hidden="true" />
                      <Show when={props.hasCurrentTask}>
                        <SignalDot tone="working" class="ui-sidebar-menu-badge absolute top-1 right-1" />
                      </Show>
                    </TooltipTrigger>
                    <TooltipContent class="whitespace-nowrap">{t("shell.sidebar.tasks")}</TooltipContent>
                  </TooltipRoot>
                  <PopoverContent
                    data-tasks-flyout=""
                    aria-label={t("shell.sidebar.tasks")}
                    class="flex max-h-[min(70vh,520px)] w-[288px] flex-col overflow-hidden p-0"
                  >
                    <div
                      data-tasks-flyout-header=""
                      class="flex h-9 shrink-0 items-center gap-1 border-b border-border px-2.5"
                    >
                      <span class="text-caption font-semibold text-neutral-950">{t("shell.sidebar.tasks")}</span>
                      <div class="ml-auto flex items-center gap-0.5">
                        <TasksFilterMenu {...props.filter} />
                        <TasksAddMenu
                          projects={props.projects}
                          onNewChat={props.onNewChat}
                          onNewTaskIn={props.onNewTaskIn}
                          onAddWorkdir={props.onAddWorkdir}
                          onAfterSelect={() => props.setTasksOpen(false)}
                        />
                      </div>
                    </div>
                    <div
                      class="min-h-0 flex-1 overflow-x-hidden overflow-y-auto p-2"
                      data-arrastre-scroll=""
                    >
                      {props.renderTaskList()}
                    </div>
                  </PopoverContent>
                </Popover>
              </Match>

              <Match when={section().descriptor.kind === "button" && section().descriptor.onActivate}>
                {(activate) => (
                  <TooltipRoot openDelay={RETARDO_TOOLTIP} placement="right" gutter={8}>
                    <TooltipTrigger
                      as="button"
                      type="button"
                      data-rail-button={section().id}
                      data-active={section().descriptor.isActive?.() ? "true" : undefined}
                      aria-label={section().descriptor.label()}
                      class={TRIGGER}
                      onClick={() => {
                        activate()();
                        props.setTasksOpen(false);
                      }}
                    >
                      <Show when={section().descriptor.renderIcon}>{(icon) => icon()()}</Show>
                    </TooltipTrigger>
                    <TooltipContent class="whitespace-nowrap">{section().descriptor.label()}</TooltipContent>
                  </TooltipRoot>
                )}
              </Match>
            </Switch>
          )}
        </KeyedList>
      </div>
    </div>
  );
}
