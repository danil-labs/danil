import { For } from "solid-js";
import { t } from "../../../ui/src/lib/i18n";
import { cn } from "../../../ui/src/lib/utils";
import { Spinner } from "../../../ui/src/Spinner";

const TASK_SKELETON_WIDTHS = ["w-3/4", "w-2/3", "w-4/5"] as const;

export function WorkspaceRailSkeleton(props: { groups: readonly number[] }) {
  return (
    <div class="flex w-full flex-col" aria-busy="true" data-workspace-rail-skeleton="">
      <div class="flex w-full flex-col" aria-hidden="true">
        <For each={props.groups}>
          {(count, groupIdx) => (
            <div class="flex w-full flex-col items-center gap-2" classList={{ "mt-3": groupIdx() > 0 }}>
              <For each={Array.from({ length: count })}>
                {() => (
                  <div class="grid h-[calc(2rem+8px)] min-h-10 w-full shrink-0 place-items-center" data-workspace-tile-skeleton="">
                    <span class="size-8 rounded-md bg-neutral-200/70 motion-safe:animate-skeleton" />
                  </div>
                )}
              </For>
            </div>
          )}
        </For>
      </div>
      <div class="grid h-7 w-full shrink-0 place-items-center" role="status" data-workspace-rail-loading="">
        <Spinner size={14} speed="slow" class="text-neutral-500" label={t("shell.workspaces.danil_loading")} />
      </div>
    </div>
  );
}

export function SidebarTasksSkeleton() {
  return (
    <div class="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1.5 py-1" role="status" aria-busy="true" data-sidebar-tasks-loading="">
      <div class="flex items-center gap-2 px-2.5 py-1 text-caption text-neutral-500">
        <Spinner size={12} class="text-neutral-500" />
        <span>{t("shell.workspaces.danil_loading")}</span>
      </div>
      <div class="grid gap-1" aria-hidden="true">
        <For each={TASK_SKELETON_WIDTHS}>
          {(width) => (
            <div class="flex flex-col gap-1.5 rounded-lg px-2.5 py-2" data-sidebar-task-skeleton="">
              <span class={cn("block h-3 rounded bg-neutral-200/70 motion-safe:animate-skeleton", width)} />
              <span class="block h-2.5 w-1/2 rounded bg-neutral-200/50 motion-safe:animate-skeleton" />
            </div>
          )}
        </For>
      </div>
    </div>
  );
}

export function WorkspaceNameSkeleton() {
  return <span class="block h-3.5 w-24 rounded bg-neutral-200/70 motion-safe:animate-skeleton" aria-hidden="true" data-workspace-name-skeleton="" />;
}
