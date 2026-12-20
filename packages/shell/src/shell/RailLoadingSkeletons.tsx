import { For } from "solid-js";
import { Skeleton } from "../../../ui/src/Skeleton";

export function WorkspaceRailSkeleton(props: { groups: readonly number[] }) {
  return (
    <div class="flex w-full flex-col" aria-hidden="true" data-workspace-rail-skeleton="">
      <For each={props.groups}>
        {(count, groupIdx) => (
          <div class="flex w-full flex-col items-center gap-2" classList={{ "mt-3": groupIdx() > 0 }}>
            <For each={Array.from({ length: count })}>
              {() => (
                <div class="grid h-[calc(2rem+8px)] min-h-10 w-full shrink-0 place-items-center" data-workspace-tile-skeleton="">
                  <Skeleton tone="rail" class="size-8" />
                </div>
              )}
            </For>
          </div>
        )}
      </For>
    </div>
  );
}
