import { type ComponentProps, Show } from "solid-js";
import GitBranch from "lucide-solid/icons/git-branch";
import { t } from "../../../../ui/src/lib/i18n";
import { Button } from "../../../../ui/src/Button";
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

/** El sitio del botón de delegadas cuando no hay ninguna: apagado, para que la barra no cambie de forma. */
export function DelegatedNone() {
  return <Button type="button" variant="chrome" size="iconCompact"
    class="relative size-[30px] cursor-default text-neutral-500 opacity-60 hover:bg-transparent"
    data-delegated-trigger="toolbar" aria-disabled="true"
    aria-label={t("chat.delegation.none")} title={t("chat.delegation.none")}>
    <GitBranch size={14} aria-hidden="true" />
  </Button>;
}

export function DelegatedToolbar(props: { model: DelegatedPanelModel; pressed: boolean; onClick: () => void }) {
  const rows = () => delegatedRailRows(props.model.rows, true, props.model.live, props.model.approvals);
  return <Show when={rows().length || props.model.error} fallback={<DelegatedNone />}>
    <Button type="button" variant={props.pressed ? "secondary" : "chrome"} size="iconCompact"
      class="relative size-[30px] text-neutral-500"
      data-delegated-trigger="toolbar"
      aria-pressed={props.pressed}
      aria-label={t("chat.delegation.open", { count: rows().length })}
      title={t("chat.delegation.open", { count: rows().length })}
      onClick={props.onClick}>
      <GitBranch size={14} aria-hidden="true" />
      <span class="absolute -top-0.5 -right-0.5 min-w-3 rounded-sm bg-surface-raised px-0.5 text-[9px] leading-3 tabular-nums">{rows().length}</span>
    </Button>
  </Show>;
}
