import Plus from "lucide-solid/icons/plus";
import { For, Show } from "solid-js";
import type {
  CreateWorkspaceProjectInput,
  UpdateWorkspaceProjectInput,
  WorkspaceProject,
} from "../../../platform-client/src/workspace-projects";
import { t } from "../../../ui/src/lib/i18n";
import { ProjectIconBadge } from "../../../ui/src/ProjectIcon";
import { SidebarCard, SidebarCardAction } from "../../../ui/src/SidebarCard";

export type WorkspaceProjectItem = WorkspaceProject;
export type { CreateWorkspaceProjectInput, UpdateWorkspaceProjectInput };

/**
 * Collapsible Proyectos content placed below Danil Agents and above Tareas.
 * Renders workspace projects as SidebarCards with their icon badge and borderless `+` action.
 */
export function ProjectsSection(props: {
  projects: WorkspaceProjectItem[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onNewTask?: (id: string) => void;
}) {
  return (
    <Show
      when={props.projects.length > 0}
      fallback={
        <p class="m-0 px-[18px] py-1 text-caption text-neutral-500" data-sidebar-projects-empty="">
          {t("shell.sidebar.projects_empty")}
        </p>
      }
    >
      <div class="flex min-w-0 flex-col gap-1.5 px-2 pb-1 motion-safe:animate-fade-in" data-projects-dock="">
        <For each={props.projects}>
          {(item) => (
            <SidebarCard
              data-sidebar-card="project"
              data-workspace-project={item.id}
              active={props.selectedId === item.id}
              class="pr-[3px]"
              leading={
                <ProjectIconBadge
                  icon={item.icon}
                  color={item.color}
                  iconImage={item.iconImage}
                  size={28}
                />
              }
              title={item.name}
              subtitle={
                item.folderIds.length > 0
                  ? t("shell.sidebar.projects_folders_selected", { count: item.folderIds.length })
                  : undefined
              }
              ariaLabel={item.name}
              onClick={() => props.onSelect(item.id)}
              trailing={
                <SidebarCardAction
                  ariaLabel={item.name}
                  title={item.name}
                  class="opacity-0 transition-opacity group-hover/sidebar-card:opacity-100 group-focus-within/sidebar-card:opacity-100 focus-visible:opacity-100"
                  onClick={() => (props.onNewTask ?? props.onSelect)(item.id)}
                >
                  <Plus size={16} aria-hidden="true" />
                </SidebarCardAction>
              }
            />
          )}
        </For>
      </div>
    </Show>
  );
}
