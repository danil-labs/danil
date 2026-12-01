import Inbox from "lucide-solid/icons/inbox";
import { lazy, Match, Show, Suspense, Switch, type JSX } from "solid-js";
import { KeyedList } from "../../../ui/src/KeyedList";
import { t } from "../../../ui/src/lib/i18n";
import type { Project } from "../../../ui/src/lib/model";
import type { AddWorkdirMode } from "../../../ui/src/lib/workdirKind";
import { Pressable } from "../../../ui/src/Pressable";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "../../../ui/src/sidebar";
import type { AgentDockProps } from "./AgentDock";
import { ProjectsSection, type WorkspaceProjectItem } from "./ProjectsSection";
import {
  CORE_RAIL_SECTION_IDS,
  resetRailLayout,
  type ResolvedRailSection,
} from "./rail-layout";
import { TasksFilterMenu, type SidebarFilterProps } from "./SidebarFilter";
import TasksAddMenu from "./TasksAddMenu";

// Fuera de la carga inicial: los Danil Bots llegan un instante después de la lista.
const AgentDock = lazy(() => import("./AgentDock"));

/**
 * Expanded left-rail sections in their user-configured order:
 * Inbox, Danil Bots, Proyectos, Tareas, and registered feature/plugin buttons or sections.
 */
export function SidebarSections(props: {
  sections: ResolvedRailSection[];
  inboxActive: boolean;
  inboxUnread: number;
  onShowInbox: () => void;
  botsProps: AgentDockProps;
  workspaceProjects: WorkspaceProjectItem[];
  selectedWorkspaceProject: string | null;
  onSelectWorkspaceProject: (id: string) => void;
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
              <div class="shrink-0 px-2 pb-1" data-rail-section={section().id}>
                <SidebarMenu>
                  <SidebarMenuItem>
                    <SidebarMenuButton
                      data-sidebar-inbox=""
                      isActive={props.inboxActive}
                      aria-current={props.inboxActive ? "page" : undefined}
                      onClick={() => props.onShowInbox()}
                    >
                      <Inbox size={15} class="text-neutral-500" aria-hidden="true" />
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

            <Match when={section().id === CORE_RAIL_SECTION_IDS.AGENTS}>
              <div class="shrink-0" data-rail-section={section().id}>
                <Suspense fallback={<div class="h-[62px] shrink-0" />}>
                  <AgentDock {...props.botsProps} />
                </Suspense>
              </div>
            </Match>

            <Match when={section().id === CORE_RAIL_SECTION_IDS.PROJECTS}>
              <div class="shrink-0" data-rail-section={section().id}>
                <ProjectsSection
                  projects={props.workspaceProjects}
                  selectedId={props.selectedWorkspaceProject}
                  onSelect={props.onSelectWorkspaceProject}
                  onNew={props.onNewWorkspaceProject}
                />
              </div>
            </Match>

            <Match when={section().id === CORE_RAIL_SECTION_IDS.TASKS}>
              <section
                aria-label={t("shell.sidebar.tasks")}
                data-rail-section={section().id}
                data-sidebar-tasks-section=""
                class="mt-2 flex min-h-0 flex-1 flex-col border-t border-border pt-2"
              >
                <div
                  data-sidebar-tasks-header=""
                  class="flex h-7 shrink-0 items-center gap-1 px-2"
                >
                  <span class="text-caption font-medium text-neutral-500">{t("shell.sidebar.tasks")}</span>
                  <div class="ml-auto flex items-center gap-0.5">
                    <TasksFilterMenu {...props.filter} />
                    <TasksAddMenu
                      projects={props.projects}
                      onNewChat={props.onNewChat}
                      onNewTaskIn={props.onNewTaskIn}
                      onAddWorkdir={props.onAddWorkdir}
                    />
                  </div>
                </div>
                <div
                  class="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto px-2 pb-2"
                  data-arrastre-scroll=""
                >
                  {props.renderTaskList()}
                </div>
              </section>
            </Match>

            <Match when={section().descriptor.kind === "button" && section().descriptor.onActivate}>
              {(activate) => (
                <div class="shrink-0 px-2 pb-1" data-rail-section={section().id}>
                  <SidebarMenu>
                    <SidebarMenuItem>
                      <SidebarMenuButton
                        isActive={section().descriptor.isActive?.()}
                        selectionMark={false}
                        aria-label={section().descriptor.label()}
                        data-rail-button={section().id}
                        class="font-medium text-neutral-700 hover:text-neutral-950"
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
                <section
                  data-rail-section={section().id}
                  aria-label={section().descriptor.label()}
                  class="shrink-0 border-t border-border px-2 pt-2 pb-1"
                >
                  <div class="flex h-7 items-center gap-1">
                    <span class="truncate text-caption font-medium text-neutral-500">
                      {section().descriptor.label()}
                    </span>
                    <Show when={section().descriptor.renderActions}>
                      {(actions) => <div class="ml-auto flex shrink-0 items-center gap-0.5">{actions()()}</div>}
                    </Show>
                  </div>
                  <div class="mt-1 min-w-0">{renderPlugin()()}</div>
                </section>
              )}
            </Match>
          </Switch>
        )}
      </KeyedList>
    </Show>
  );
}
