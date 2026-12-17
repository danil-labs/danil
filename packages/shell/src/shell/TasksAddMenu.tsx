import FolderOpen from "lucide-solid/icons/folder-open";
import FolderPlus from "lucide-solid/icons/folder-plus";
import Link from "lucide-solid/icons/link";
import MessageSquare from "lucide-solid/icons/message-square";
import Plus from "lucide-solid/icons/plus";
import { createMemo, createSignal, For, Show } from "solid-js";
import { capabilities } from "../../../host/src/platform";
import { FolderSquare } from "../../../features/projects/src/screens/FolderChip";
import { Button } from "../../../ui/src/Button";
import { MarcaGitHost } from "../../../ui/src/icons";
import { t } from "../../../ui/src/lib/i18n";
import { carpetaFaltanteEnDisco, type Project } from "../../../ui/src/lib/model";
import { cn } from "../../../ui/src/lib/utils";
import type { AddWorkdirMode } from "../../../ui/src/lib/workdirKind";
import { ITEM_DE_MENU, Popover, PopoverContent, PopoverTrigger } from "../../../ui/src/Popover";
import { Pressable } from "../../../ui/src/Pressable";

export type TasksAddMenuProps = {
  projects: Project[];
  branchOf?: (projectId: string) => string | null | undefined;
  onNewChat: () => void;
  onNewTaskIn: (projectId: string) => void;
  onAddWorkdir: (mode: AddWorkdirMode) => void;
  onAfterSelect?: () => void;
  class?: string;
};

const ROW = cn(ITEM_DE_MENU, "flex items-center gap-2 py-1.5");

/** Popover '+' menu in the Tareas header for standalone chat, folder tasks, and AddWorkdir quick actions. */
export default function TasksAddMenu(props: TasksAddMenuProps) {
  const [open, setOpen] = createSignal(false);
  const availableProjects = createMemo(() =>
    props.projects.filter((project) => !carpetaFaltanteEnDisco(project)),
  );

  const pick = (action: () => void) => {
    setOpen(false);
    action();
    props.onAfterSelect?.();
  };

  return (
    <Popover open={open()} onOpenChange={setOpen} placement="bottom-end" gutter={4}>
      <PopoverTrigger
        as={(p: object) => (
          <Button
            {...p}
            variant="ghost"
            size="icon"
            class={cn("size-6 shrink-0 text-neutral-500", props.class)}
            data-tasks-add=""
            aria-haspopup="menu"
            aria-label={t("shell.sidebar.new_task")}
            title={t("shell.sidebar.new_task")}
          >
            <Plus size={16} aria-hidden="true" />
          </Button>
        )}
      />
      <PopoverContent
        role="menu"
        aria-label={t("shell.sidebar.new_task")}
        data-tasks-add-menu=""
        class="w-64 p-1.5"
      >
        <Pressable
          role="menuitem"
          data-add-menu-chat=""
          class={ROW}
          onClick={() => pick(() => props.onNewChat())}
        >
          <MessageSquare size={14} class="shrink-0 text-neutral-500" aria-hidden="true" />
          <span class="min-w-0 flex-1 truncate">{t("shell.sidebar.add_menu.chat")}</span>
          <span class="shrink-0 text-caption text-neutral-500">{t("shell.sidebar.view.no_folder")}</span>
        </Pressable>

        <div role="separator" class="my-1 h-px bg-border" />

        <div role="group" aria-label={t("shell.sidebar.add_menu.start_in")} class="grid gap-0.5">
          <div class="px-2 py-1 text-caption font-medium text-neutral-500">
            {t("shell.sidebar.add_menu.start_in")}
          </div>
          <Show
            when={availableProjects().length > 0}
            fallback={
              <p class="m-0 px-2 py-1 text-caption text-neutral-500">
                {t("shell.sidebar.projects_empty")}
              </p>
            }
          >
            <div class="grid max-h-44 gap-0.5 overflow-x-hidden overflow-y-auto" data-add-menu-folders="">
              <For each={availableProjects()}>
                {(project) => {
                  const branch = () => project.branch ?? props.branchOf?.(project.id) ?? null;
                  return (
                    <Pressable
                      role="menuitem"
                      data-add-menu-folder-id={project.id}
                      class={ROW}
                      onClick={() => pick(() => props.onNewTaskIn(project.id))}
                    >
                      <FolderSquare id={project.id} />
                      <span class="min-w-0 flex-1 truncate">{project.name}</span>
                      <Show when={branch()}>
                        {(name) => (
                          <span class="max-w-[84px] shrink-0 truncate font-mono text-2xs text-neutral-500">
                            {name()}
                          </span>
                        )}
                      </Show>
                    </Pressable>
                  );
                }}
              </For>
            </div>
          </Show>
        </div>

        <div role="separator" class="my-1 h-px bg-border" />

        <div class="grid gap-0.5" data-add-menu-quick="">
          <Pressable
            role="menuitem"
            data-add-menu-github=""
            class={ROW}
            onClick={() => pick(() => props.onAddWorkdir("github"))}
          >
            <MarcaGitHost id="github" size={14} />
            <span class="min-w-0 flex-1 truncate">{t("shell.sidebar.add_menu.github")}</span>
          </Pressable>
          <Pressable
            role="menuitem"
            data-add-menu-url=""
            class={ROW}
            onClick={() => pick(() => props.onAddWorkdir("url"))}
          >
            <Link size={14} class="shrink-0 text-neutral-500" aria-hidden="true" />
            <span class="min-w-0 flex-1 truncate">{t("shell.sidebar.add_menu.url")}</span>
          </Pressable>
          <Show when={capabilities().nativeWindow}>
            <Pressable
              role="menuitem"
              data-add-menu-folder=""
              class={ROW}
              onClick={() => pick(() => props.onAddWorkdir("folder"))}
            >
              <FolderOpen size={14} class="shrink-0 text-neutral-500" aria-hidden="true" />
              <span class="min-w-0 flex-1 truncate">{t("shell.sidebar.add_menu.folder")}</span>
            </Pressable>
          </Show>
          <Pressable
            role="menuitem"
            data-add-menu-empty=""
            class={ROW}
            onClick={() => pick(() => props.onAddWorkdir("empty"))}
          >
            <FolderPlus size={14} class="shrink-0 text-neutral-500" aria-hidden="true" />
            <span class="min-w-0 flex-1 truncate">{t("shell.sidebar.add_menu.empty")}</span>
          </Pressable>
        </div>
      </PopoverContent>
    </Popover>
  );
}
