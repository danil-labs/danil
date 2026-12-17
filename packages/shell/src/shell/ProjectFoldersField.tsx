import Check from "lucide-solid/icons/check";
import Search from "lucide-solid/icons/search";
import { createMemo, For, Show } from "solid-js";
import { type Machine, unavailable } from "../../../features/machines/src/queries/store";
import { FolderSquare } from "../../../features/projects/src/screens/FolderChip";
import { Input } from "../../../ui/src/Input";
import { t } from "../../../ui/src/lib/i18n";
import { carpetaFaltanteEnDisco, type Project } from "../../../ui/src/lib/model";
import { cn } from "../../../ui/src/lib/utils";
import { Pressable } from "../../../ui/src/Pressable";
import { filterFoldersByQuery } from "../../../ui/src/projectIcons";

/**
 * Searchable repositories/folders checklist inside New/Edit Workspace Project.
 * Disables folders that are local-only on an offline other machine with no remote
 * while preserving already-checked selections.
 */
export function ProjectFoldersField(props: {
  folders: Project[];
  query: string;
  onQuery: (value: string) => void;
  selectedIds: string[];
  onToggle: (id: string) => void;
  selectedMachine: Machine | null;
  allMachines: Machine[];
}) {
  const availableFolders = createMemo(() =>
    props.folders.filter((folder) => !carpetaFaltanteEnDisco(folder) || props.selectedIds.includes(folder.id)),
  );
  const filteredFolders = createMemo(() => filterFoldersByQuery(availableFolders(), props.query));

  return (
    <Show when={availableFolders().length > 0}>
      <div class="grid gap-1.5" data-project-folders-picker="">
        <span class="text-caption font-medium text-neutral-500">
          {t("shell.sidebar.projects_folders")}
        </span>
        <div class="relative">
          <Search
            size={13}
            class="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-neutral-500"
            aria-hidden="true"
          />
          <Input
            data-project-folder-search=""
            value={props.query}
            placeholder={t("shell.sidebar.projects_folders_search")}
            class="pl-8"
            onInput={(e) => props.onQuery(e.currentTarget.value)}
          />
        </div>
        <div class="grid max-h-36 gap-0.5 overflow-y-auto rounded-md border border-border p-1">
          <Show
            when={filteredFolders().length > 0}
            fallback={
              <p
                data-project-folders-no-match=""
                class="m-0 px-2 py-2.5 text-center text-caption text-neutral-500"
              >
                {t("shell.sidebar.projects_folders_no_match")}
              </p>
            }
          >
            <For each={filteredFolders()}>
              {(folder) => {
                const checked = () => props.selectedIds.includes(folder.id);
                const incompatible = () => {
                  const target = props.selectedMachine;
                  return Boolean(target && unavailable(target, folder, props.allMachines) === "project");
                };
                return (
                  <Pressable
                    role="checkbox"
                    data-project-folder-option={folder.id}
                    aria-checked={checked()}
                    disabled={incompatible()}
                    title={
                      incompatible()
                        ? t("shell.machines.no_project_hint", { project: folder.name })
                        : undefined
                    }
                    class="flex w-full items-center gap-2 rounded-sm px-2 py-1 text-left text-ui hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-50"
                    onClick={() => props.onToggle(folder.id)}
                  >
                    <span
                      aria-hidden="true"
                      class={cn(
                        "grid size-3.5 shrink-0 place-items-center rounded-[3px] border",
                        checked()
                          ? "border-neutral-950 bg-neutral-950 text-surface-raised"
                          : "border-neutral-500",
                      )}
                    >
                      <Show when={checked()}>
                        <Check size={10} stroke-width={3} />
                      </Show>
                    </span>
                    <FolderSquare id={folder.id} />
                    <span class="min-w-0 flex-1 truncate">{folder.name}</span>
                    <Show when={incompatible()}>
                      <span
                        class="shrink-0 text-2xs text-neutral-500"
                        data-project-folder-incompatible=""
                      >
                        {t("shell.machines.no_project")}
                      </span>
                    </Show>
                  </Pressable>
                );
              }}
            </For>
          </Show>
        </div>
      </div>
    </Show>
  );
}
