import Check from "lucide-solid/icons/check";
import { createSignal, For, Show } from "solid-js";
import { AgentAvatar } from "../../../features/projects/src/screens/AgentAvatar";
import { FolderSquare } from "../../../features/projects/src/screens/FolderChip";
import { Button } from "../../../ui/src/Button";
import { Dialog, DialogContent, DialogTitle } from "../../../ui/src/Dialog";
import { Input } from "../../../ui/src/Input";
import { enfocar } from "../../../ui/src/lib/focus";
import { t } from "../../../ui/src/lib/i18n";
import type { Project } from "../../../ui/src/lib/model";
import { cn } from "../../../ui/src/lib/utils";
import { Pressable } from "../../../ui/src/Pressable";
import type { DockAgent } from "./dockLayout";
import type { CreateWorkspaceProjectInput } from "./ProjectsSection";

/** Modal shell for creating a Workspace Project (name, attached repos/folders, Danil Bots). */
export default function NewWorkspaceProjectDialog(props: {
  open: boolean;
  folders: Project[];
  bots: DockAgent[];
  onClose: () => void;
  onCreate: (input: CreateWorkspaceProjectInput) => void;
}) {
  const [name, setName] = createSignal("");
  const [selectedFolders, setSelectedFolders] = createSignal<string[]>([]);
  const [selectedBots, setSelectedBots] = createSignal<string[]>([]);

  const reset = () => {
    setName("");
    setSelectedFolders([]);
    setSelectedBots([]);
  };

  const toggle = (list: string[], value: string) =>
    list.includes(value) ? list.filter((item) => item !== value) : [...list, value];

  const close = () => {
    reset();
    props.onClose();
  };

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    const trimmed = name().trim();
    if (!trimmed) return;
    props.onCreate({
      name: trimmed,
      folderIds: selectedFolders(),
      botNames: selectedBots(),
    });
    close();
  };

  return (
    <Dialog open={props.open} onOpenChange={(next) => { if (!next) close(); }}>
      <DialogContent class="max-w-[440px]" data-new-workspace-project-dialog="">
        <DialogTitle class="m-0 text-lead font-semibold">
          {t("shell.sidebar.projects_new")}
        </DialogTitle>
        <form class="grid gap-3 pt-3" onSubmit={submit}>
          <label class="grid gap-1 text-ui">
            <span class="text-caption font-medium text-neutral-500">
              {t("shell.sidebar.projects_name")}
            </span>
            <Input
              ref={enfocar}
              value={name()}
              placeholder={t("shell.sidebar.projects_name")}
              onInput={(e) => setName(e.currentTarget.value)}
            />
          </label>

          <Show when={props.folders.length > 0}>
            <div class="grid gap-1">
              <span class="text-caption font-medium text-neutral-500">
                {t("shell.sidebar.projects_folders")}
              </span>
              <div class="grid max-h-32 gap-0.5 overflow-y-auto rounded-md border border-border p-1">
                <For each={props.folders}>
                  {(folder) => {
                    const checked = () => selectedFolders().includes(folder.id);
                    return (
                      <Pressable
                        role="checkbox"
                        aria-checked={checked()}
                        class="flex w-full items-center gap-2 rounded-sm px-2 py-1 text-left text-ui hover:bg-surface-muted"
                        onClick={() => setSelectedFolders((prev) => toggle(prev, folder.id))}
                      >
                        <span
                          aria-hidden="true"
                          class={cn(
                            "grid size-3.5 shrink-0 place-items-center rounded-[3px] border",
                            checked() ? "border-neutral-950 bg-neutral-950 text-surface-raised" : "border-neutral-500",
                          )}
                        >
                          <Show when={checked()}><Check size={10} stroke-width={3} /></Show>
                        </span>
                        <FolderSquare id={folder.id} />
                        <span class="min-w-0 flex-1 truncate">{folder.name}</span>
                      </Pressable>
                    );
                  }}
                </For>
              </div>
            </div>
          </Show>

          <Show when={props.bots.length > 0}>
            <div class="grid gap-1">
              <span class="text-caption font-medium text-neutral-500">
                {t("shell.sidebar.projects_bots")}
              </span>
              <div class="grid max-h-32 gap-0.5 overflow-y-auto rounded-md border border-border p-1">
                <For each={props.bots}>
                  {(bot) => {
                    const checked = () => selectedBots().includes(bot.name);
                    return (
                      <Pressable
                        role="checkbox"
                        aria-checked={checked()}
                        class="flex w-full items-center gap-2 rounded-sm px-2 py-1 text-left text-ui hover:bg-surface-muted"
                        onClick={() => setSelectedBots((prev) => toggle(prev, bot.name))}
                      >
                        <span
                          aria-hidden="true"
                          class={cn(
                            "grid size-3.5 shrink-0 place-items-center rounded-[3px] border",
                            checked() ? "border-neutral-950 bg-neutral-950 text-surface-raised" : "border-neutral-500",
                          )}
                        >
                          <Show when={checked()}><Check size={10} stroke-width={3} /></Show>
                        </span>
                        <AgentAvatar name={bot.name} status={bot.status ?? "asleep"} icon={bot.icon} size={18} />
                        <span class="min-w-0 flex-1 truncate">{bot.displayName?.trim() || bot.name}</span>
                      </Pressable>
                    );
                  }}
                </For>
              </div>
            </div>
          </Show>

          <div class="flex items-center justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" size="sm" onClick={close}>
              {t("shell.sidebar.projects_cancel")}
            </Button>
            <Button type="submit" size="sm" disabled={!name().trim()}>
              {t("shell.sidebar.projects_create")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
