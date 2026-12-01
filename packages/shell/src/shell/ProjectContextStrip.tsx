import Pencil from "lucide-solid/icons/pencil";
import { For, Show } from "solid-js";
import { FolderSquare } from "../../../features/projects/src/screens/FolderChip";
import type { WorkspaceProject } from "../../../platform-client/src/workspace-projects";
import { Button } from "../../../ui/src/Button";
import { t } from "../../../ui/src/lib/i18n";
import type { Project } from "../../../ui/src/lib/model";
import { ProjectIconBadge } from "../../../ui/src/ProjectIcon";

/**
 * Subtle Project context strip shown at the top of a Project chat (below the
 * fixed 38px location/toolbar bar so Search `lupa` and Subtasks stay untouched).
 */
export default function ProjectContextStrip(props: {
  project: WorkspaceProject;
  folders: Project[];
  onEdit: () => void;
}) {
  const attached = () => {
    const byId = new Map(props.folders.map((f) => [f.id, f]));
    return props.project.folderIds.flatMap((id) => {
      const found = byId.get(id);
      return found ? [found] : [];
    });
  };

  return (
    <div
      data-project-context-strip=""
      data-workspace-project-chat={props.project.id}
      class="flex shrink-0 flex-wrap items-center gap-2 border-b border-border/60 px-4 py-2"
    >
      <div class="flex min-w-0 items-center gap-2">
        <ProjectIconBadge
          icon={props.project.icon}
          color={props.project.color}
          iconImage={props.project.iconImage}
          size={24}
        />
        <span
          data-project-chat-title=""
          class="min-w-0 truncate text-ui font-semibold text-neutral-950"
        >
          {props.project.name}
        </span>
      </div>

      <div class="flex min-w-0 flex-1 flex-wrap items-center gap-1.5" data-project-folder-pills="">
        <Show
          when={attached().length > 0}
          fallback={
            <span class="text-caption text-neutral-500">
              {t("shell.sidebar.projects_folders_none")}
            </span>
          }
        >
          <For each={attached()}>
            {(folder) => (
              <span
                data-project-folder-pill={folder.id}
                class="inline-flex max-w-[180px] items-center gap-1.5 rounded-full border border-border bg-surface-muted px-2 py-0.5 text-caption text-neutral-700"
              >
                <FolderSquare id={folder.id} />
                <span class="truncate">{folder.name}</span>
              </span>
            )}
          </For>
        </Show>
      </div>

      <Button
        type="button"
        variant="ghost"
        size="compact"
        class="shrink-0 text-neutral-500 hover:text-neutral-950"
        data-edit-workspace-project=""
        aria-label={t("shell.sidebar.projects_edit")}
        title={t("shell.sidebar.projects_edit")}
        onClick={() => props.onEdit()}
      >
        <Pencil size={13} aria-hidden="true" />
        <span>{t("shell.sidebar.projects_edit")}</span>
      </Button>
    </div>
  );
}
