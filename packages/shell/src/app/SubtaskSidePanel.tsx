import { Show, type JSX } from "solid-js";
import ChevronLeft from "lucide-solid/icons/chevron-left";
import { t } from "../../../ui/src/lib/i18n";
import { cn } from "../../../ui/src/lib/utils";
import { HEADER_HEIGHT } from "../../../host/src/window";
import { Button } from "../../../ui/src/Button";
import { SignalDot } from "../../../ui/src/SignalDot";
import { type SubtaskTarget } from "../../../ui/src/lib/taskFiles.ts";
import { type SessionRow } from "../../../ui/src/lib/session-row.ts";
import { type DelegatedPanelModel } from "../../../features/projects/src/screens/DelegatedTasks";
import { readableSessionTitle } from "../../../features/projects/src/screens/Sessions";

/**
 * A subtask's conversation inside the Subtasks tab of the task panel: «‹ Subtareas» goes back to the
 * list, then its title (+ live indicator), with its own independent composer.
 */
export default function SubtaskSidePanel(props: {
  model: () => DelegatedPanelModel | undefined;
  subtask: SubtaskTarget | null;
  live: readonly string[];
  filaDe: (id: string) => SessionRow | undefined;
  onBack: () => void;
  renderThread: (target: SubtaskTarget) => JSX.Element;
}) {
  const activeRow = () => {
    const target = props.subtask;
    if (!target) return undefined;
    return props.model()?.rows.find((row) => row.id === target.session) ?? props.filaDe(target.session);
  };
  const activeTitle = () => readableSessionTitle(activeRow()?.title ?? "");
  const isLive = () => {
    const target = props.subtask;
    return !!target && props.live.includes(target.session);
  };

  return (
    <Show when={props.subtask}>
      {(target) => (
        <div data-subtask-thread={target().session} class="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface">
          <div
            data-subtask-bar=""
            class={cn("flex shrink-0 items-center gap-1.5 border-b border-border px-3 text-neutral-500", HEADER_HEIGHT)}
          >
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-subtask-back=""
              class="-ml-1.5 h-6 shrink-0 gap-0.5 px-1.5 text-xs text-neutral-500"
              onClick={props.onBack}
            >
              <ChevronLeft size={14} aria-hidden="true" />
              {t("code.tools.back")}
            </Button>
            <span aria-hidden="true" class="shrink-0 text-neutral-500">·</span>
            <span
              data-subtask-title=""
              class="min-w-0 truncate text-xs font-medium text-neutral-950"
              title={activeTitle()}
            >
              {activeTitle()}
            </span>
            <Show when={isLive()}>
              <SignalDot tone="success" />
            </Show>
          </div>
          <div class="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            {props.renderThread(target())}
          </div>
        </div>
      )}
    </Show>
  );
}
