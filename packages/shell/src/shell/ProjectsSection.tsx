import Plus from "lucide-solid/icons/plus";
import { For, Show } from "solid-js";
import type {
  CreateWorkspaceProjectInput,
  UpdateWorkspaceProjectInput,
  WorkspaceProject,
} from "../../../platform-client/src/workspace-projects";
import { t } from "../../../ui/src/lib/i18n";
import type { Project } from "../../../ui/src/lib/model";
import { ProjectIconBadge } from "../../../ui/src/ProjectIcon";
import { SidebarCard, SidebarCardAction } from "../../../ui/src/SidebarCard";

export type WorkspaceProjectItem = WorkspaceProject;
export type { CreateWorkspaceProjectInput, UpdateWorkspaceProjectInput };

/**
 * Collapsible Proyectos content placed below Danil Agents and above Tareas.
 * Renders workspace projects and folder cards with plain borderless `+` actions.
 */
export function ProjectsSection(props: {
  projects: WorkspaceProjectItem[];
  folders: readonly Project[];
  selectedId: string | null;
  activeFolderId: string | null;
  taskCountOf: (folderId: string) => number;
  onSelect: (id: string) => void;
  onOpenFolder: (folderId: string) => void;
  onNewTaskIn: (folderId: string) => void;
}) {
  return (
    <Show
      when={props.projects.length > 0 || props.folders.length > 0}
      fallback={
        <p class="m-0 px-2 py-1 text-caption text-neutral-500" data-sidebar-projects-empty="">
          {t("shell.sidebar.projects_empty")}
        </p>
      }
    >
      <div class="flex min-w-0 flex-col gap-1.5 px-2 pb-1" data-projects-dock="">
        <For each={props.projects}>
          {(item) => (
            <SidebarCard
              data-sidebar-card="project"
              data-workspace-project={item.id}
              active={props.selectedId === item.id}
              leading={
                <ProjectIconBadge
                  icon={item.icon}
                  color={item.color}
                  iconImage={item.iconImage}
                  size={20}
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
                  onClick={() => props.onSelect(item.id)}
                >
                  <Plus size={14} aria-hidden="true" />
                </SidebarCardAction>
              }
            />
          )}
        </For>
        <For each={props.folders}>
          {(folder) => {
            const count = () => props.taskCountOf(folder.id);
            return (
              <SidebarCard
                data-sidebar-card="project"
                data-sidebar-project={folder.id}
                active={props.activeFolderId === folder.id}
                title={folder.name}
                subtitle={count() > 0 ? `${count()} ${t("shell.sidebar.tasks").toLowerCase()}` : undefined}
                ariaLabel={folder.name}
                onClick={() => props.onOpenFolder(folder.id)}
                trailing={
                  <SidebarCardAction
                    ariaLabel={t("shell.sidebar.new_task_in", { name: folder.name })}
                    title={t("shell.sidebar.new_task_in", { name: folder.name })}
                    onClick={() => props.onNewTaskIn(folder.id)}
                  >
                    <Plus size={14} aria-hidden="true" />
                  </SidebarCardAction>
                }
              />
            );
          }}
        </For>
      </div>
    </Show>
  );
}
