import Plus from "lucide-solid/icons/plus";
import { For, Show } from "solid-js";
import type {
  CreateWorkspaceProjectInput,
  UpdateWorkspaceProjectInput,
  WorkspaceProject,
} from "../../../platform-client/src/workspace-projects";
import { Button } from "../../../ui/src/Button";
import { t } from "../../../ui/src/lib/i18n";
import { ProjectIconBadge } from "../../../ui/src/ProjectIcon";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "../../../ui/src/sidebar";

export type WorkspaceProjectItem = WorkspaceProject;
export type { CreateWorkspaceProjectInput, UpdateWorkspaceProjectInput };

/** Expanded Proyectos rail section (placed below Danil Bots, above Tareas). */
export function ProjectsSection(props: {
  projects: WorkspaceProjectItem[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
}) {
  return (
    <section
      aria-label={t("shell.sidebar.projects")}
      data-sidebar-projects=""
      class="shrink-0 border-t border-border pt-2"
    >
      <div class="flex h-7 items-center gap-1 px-2">
        <span class="text-caption font-medium text-neutral-500">{t("shell.sidebar.projects")}</span>
        <Button
          variant="ghost"
          size="icon"
          class="ml-auto size-6 shrink-0 text-neutral-500"
          data-new-workspace-project=""
          aria-label={t("shell.sidebar.projects_new")}
          title={t("shell.sidebar.projects_new")}
          onClick={() => props.onNew()}
        >
          <Plus size={14} aria-hidden="true" />
        </Button>
      </div>
      <Show
        when={props.projects.length > 0}
        fallback={
          <p class="m-0 px-2 py-1 text-caption text-neutral-500" data-sidebar-projects-empty="">
            {t("shell.sidebar.projects_empty")}
          </p>
        }
      >
        <SidebarMenu class="px-1">
          <For each={props.projects}>
            {(item) => (
              <SidebarMenuItem>
                <SidebarMenuButton
                  data-workspace-project={item.id}
                  isActive={props.selectedId === item.id}
                  onClick={() => props.onSelect(item.id)}
                >
                  <ProjectIconBadge
                    icon={item.icon}
                    color={item.color}
                    iconImage={item.iconImage}
                    size={18}
                  />
                  <span>{item.name}</span>
                  <Show when={item.folderIds.length > 0}>
                    <span class="ui-sidebar-menu-badge text-2xs text-neutral-500 tabular-nums">
                      {item.folderIds.length}
                    </span>
                  </Show>
                </SidebarMenuButton>
              </SidebarMenuItem>
            )}
          </For>
        </SidebarMenu>
      </Show>
    </section>
  );
}
