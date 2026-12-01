import Folder from "lucide-solid/icons/folder";
import Layers from "lucide-solid/icons/layers";
import Plus from "lucide-solid/icons/plus";
import X from "lucide-solid/icons/x";
import { createMemo, createSignal, For, Show } from "solid-js";
import { type SessionRow, threadTitle } from "../../../features/projects/src/screens/Sessions";
import { Button } from "../../../ui/src/Button";
import { type Project } from "../../../ui/src/lib/model";
import { cn } from "../../../ui/src/lib/utils";
import { type WorkspaceProjectItem } from "./ProjectsSection";

export type ProjectTaskEntry = {
  folderId: string;
  folderName: string | null;
  row: SessionRow;
  taskRef: string;
};

export default function WorkspaceProjectView(props: {
  project: WorkspaceProjectItem;
  folders: Project[];
  tasks: ProjectTaskEntry[];
  standaloneTasks: ProjectTaskEntry[];
  liveTaskIds: string[];
  approvingTaskIds: string[];
  onOpenTask: (folderId: string, taskId: string) => void;
  onNewTask: (folderId?: string) => void;
  onAssignTask: (taskRef: string) => void;
  onUnassignTask: (taskRef: string) => void;
}) {
  const [addingExisting, setAddingExisting] = createSignal(false);

  const folderNames = createMemo(() => {
    const byId = new Map(props.folders.map((f) => [f.id, f.name]));
    return props.project.folderIds.map((id) => ({
      id,
      name: byId.get(id) ?? id,
    }));
  });

  const sortedTasks = createMemo(() =>
    [...props.tasks].sort((a, b) => (b.row.updated_at ?? 0) - (a.row.updated_at ?? 0)),
  );

  const defaultFolderId = () => props.project.folderIds[0] || undefined;

  return (
    <div class="flex h-full min-h-0 flex-col bg-surface text-neutral-950" data-workspace-project-view={props.project.id}>
      <header class="flex shrink-0 flex-wrap items-center gap-3 border-b border-border px-6 py-4">
        <div class="flex min-w-0 flex-1 items-center gap-2.5">
          <span class="grid size-8 shrink-0 place-items-center rounded-md bg-neutral-200 text-neutral-700">
            <Layers size={16} aria-hidden="true" />
          </span>
          <div class="min-w-0">
            <h1 class="m-0 truncate text-lead font-semibold text-neutral-950">{props.project.name}</h1>
            <p class="m-0 text-caption text-neutral-500">
              {sortedTasks().length === 1 ? "1 tarea agrupada" : `${sortedTasks().length} tareas agrupadas`}
            </p>
          </div>
        </div>
        <div class="flex shrink-0 items-center gap-2">
          <Show when={props.standaloneTasks.length > 0}>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setAddingExisting((v) => !v)}
            >
              {addingExisting() ? "Cerrar lista" : "Agregar existente"}
            </Button>
          </Show>
          <Button
            variant="primary"
            size="sm"
            onClick={() => props.onNewTask(defaultFolderId())}
          >
            <Plus size={14} aria-hidden="true" />
            <span>Nueva tarea</span>
          </Button>
        </div>
      </header>

      <Show when={folderNames().length > 0 || props.project.botNames.length > 0}>
        <div class="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border px-6 py-2.5">
          <For each={folderNames()}>
            {(f) => (
              <span class="inline-flex items-center gap-1 rounded-md bg-neutral-100 px-2 py-0.5 text-caption text-neutral-700">
                <Folder size={12} class="text-neutral-500" aria-hidden="true" />
                <span>{f.name}</span>
              </span>
            )}
          </For>
          <For each={props.project.botNames}>
            {(bot) => (
              <span class="inline-flex items-center rounded-md bg-neutral-100 px-2 py-0.5 text-caption text-neutral-700">
                @{bot}
              </span>
            )}
          </For>
        </div>
      </Show>

      <div class="min-h-0 flex-1 overflow-y-auto px-6 py-4">
        <Show when={addingExisting() && props.standaloneTasks.length > 0}>
          <div class="mb-4 rounded-lg border border-border bg-surface-muted p-3">
            <p class="m-0 mb-2 text-caption font-medium text-neutral-700">
              Selecciona una tarea suelta para moverla a {props.project.name}
            </p>
            <div class="flex max-h-48 flex-col gap-1 overflow-y-auto">
              <For each={props.standaloneTasks.slice(0, 40)}>
                {(entry) => (
                  <button
                    type="button"
                    class="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-ui text-neutral-900 hover:bg-neutral-200"
                    onClick={() => {
                      props.onAssignTask(entry.taskRef);
                      setAddingExisting(false);
                    }}
                  >
                    <span class="min-w-0 truncate">{threadTitle(entry.row)}</span>
                    <Show when={entry.folderName}>
                      <span class="shrink-0 text-caption text-neutral-500">{entry.folderName}</span>
                    </Show>
                  </button>
                )}
              </For>
            </div>
          </div>
        </Show>

        <Show
          when={sortedTasks().length > 0}
          fallback={
            <div class="flex flex-col items-start gap-2 rounded-lg border border-border bg-surface-muted px-4 py-5">
              <p class="m-0 text-ui font-medium text-neutral-900">Aún no hay tareas en este proyecto</p>
              <p class="m-0 text-caption text-neutral-500">
                Crea una tarea nueva aquí o agrega tareas existentes del workspace para agruparlas en {props.project.name}.
              </p>
            </div>
          }
        >
          <div class="flex flex-col gap-1">
            <For each={sortedTasks()}>
              {(entry) => {
                const live = () => props.liveTaskIds.includes(entry.row.id);
                const approving = () => props.approvingTaskIds.includes(entry.row.id);
                return (
                  <div class="group flex items-center gap-2 rounded-lg border border-border bg-surface-muted/50 px-3 py-2 hover:bg-neutral-100">
                    <button
                      type="button"
                      class="flex min-w-0 flex-1 items-center gap-2.5 text-left outline-none"
                      onClick={() => props.onOpenTask(entry.folderId, entry.row.id)}
                    >
                      <span
                        class={cn(
                          "size-2 shrink-0 rounded-full",
                          approving() ? "bg-warning" : live() ? "bg-success" : "bg-neutral-300",
                        )}
                        aria-hidden="true"
                      />
                      <div class="min-w-0 flex-1">
                        <div class="truncate text-ui font-medium text-neutral-950">{threadTitle(entry.row)}</div>
                        <Show when={entry.folderName}>
                          <div class="truncate text-caption text-neutral-500">{entry.folderName}</div>
                        </Show>
                      </div>
                    </button>
                    <button
                      type="button"
                      title="Quitar del proyecto"
                      aria-label="Quitar del proyecto"
                      class="grid size-6 shrink-0 place-items-center rounded-sm text-neutral-500 opacity-0 hover:bg-neutral-200 hover:text-neutral-950 group-hover:opacity-100"
                      onClick={() => props.onUnassignTask(entry.taskRef)}
                    >
                      <X size={13} aria-hidden="true" />
                    </button>
                  </div>
                );
              }}
            </For>
          </div>
        </Show>
      </div>
    </div>
  );
}
