import { type ComponentProps, Show } from "solid-js";
import GitBranch from "lucide-solid/icons/git-branch";
import { t } from "../../../../ui/src/lib/i18n";
import { BotonConAtajo } from "../../../../ui/src/Shortcut";
import { type TaskTreeRow, taskDescendants } from "../../../../ui/src/lib/tasks/index.ts";
import { delegatedRailRows } from "../model/delegatedRail";
import type Sessions from "./Sessions";
import type { SessionRow } from "./Sessions";

export type DelegatedListProps = Omit<ComponentProps<typeof Sessions>, "sessions" | "flat" | "card" | "hoverCardPlacement" | "includeArchived" | "groupByAuthor" | "groupByHandler">;

export function delegatedDescendants(rows: SessionRow[], root: TaskTreeRow): SessionRow[] {
  return taskDescendants(rows, [root]);
}

export type DelegatedPanelModel = {
  context: string;
  rows: SessionRow[];
  list: (folder: string) => DelegatedListProps;
  live: string[];
  approvals: string[];
  loading: boolean;
  error?: unknown;
  onRetry: () => void;
  onDismiss: () => void;
};

/** Cuántas subtareas pendientes están trabajando ahora (el número del botón de Subtareas). */
export function workingSubtasks(model: DelegatedPanelModel | undefined): number {
  if (!model) return 0;
  return delegatedRailRows(model.rows, true, model.live, model.approvals).filter((row) => model.live.includes(row.id)).length;
}

/**
 * El botón de Subtareas de la barra de la tarea, siempre visible junto al del panel: el número dice
 * cuántas subtareas trabajan ahora (sin número si ninguna) y abre la pestaña Subtareas del panel.
 */
export function SubtasksButton(props: { working: number; pressed: boolean; disabled?: boolean; onClick: () => void }) {
  const label = () => (props.working > 0 ? t("code.tools.subtasks_working", { count: props.working }) : t("code.tools.subtasks_button"));
  return <BotonConAtajo type="button" variant={props.pressed ? "secondary" : "chrome"} size="compact"
    class="relative h-[30px] min-w-[30px] gap-1 px-[7px] text-neutral-500"
    data-delegated-trigger="toolbar"
    disabled={props.disabled}
    aria-pressed={props.pressed}
    aria-label={label()}
    accion="panelSubtasks"
    etiqueta={label()}
    onClick={props.onClick}>
    <GitBranch size={14} aria-hidden="true" />
    <Show when={props.working > 0}>
      <span data-subtasks-working="" class="grid h-4 min-w-4 place-items-center rounded-full bg-neutral-950 px-1 font-mono text-[10px] leading-none font-semibold text-surface tabular-nums">
        {props.working}
      </span>
    </Show>
  </BotonConAtajo>;
}
