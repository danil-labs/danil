import { createEffect, createSignal, on, Show } from "solid-js";
import X from "lucide-solid/icons/x";
import { t } from "../../../../ui/src/lib/i18n";
import { cn } from "../../../../ui/src/lib/utils";
import { HEADER_HEIGHT } from "../../../../host/src/window";
import type { SenderTask } from "../../../../ui/src/lib/recipients";
import { Button } from "../../../../ui/src/Button";
import { asFailure, statusFromFailure } from "../../../../ui/src/Failure";
import { StatusNote } from "../../../../ui/src/StatusNote";
import Sessions, { readableSessionTitle, type SessionRow } from "./Sessions";
import { DelegatedSkeleton } from "../components/DelegatedSkeleton";
import { DelegatedReference } from "../components/DelegatedReference";
import { delegatedAttention, delegatedRailRows, launchCardRows, launchKindOfRow } from "../model/delegatedRail";
import { taskPriority } from "../../../../ui/src/index";
import { type DelegatedListProps, type DelegatedPanelModel } from "./DelegatedToolbar";

export { type DelegatedListProps, type DelegatedPanelModel };

/**
 * Las delegadas con la tarjeta del riel (`taskCard`): cara, título y estado; proveedor, máquina y PR.
 *
 * Sin carpeta: viven en la de su madre. No se pasa `carpetaDe` (aunque la traiga la lista) y se pide `hideFolder`.
 */
function DelegatedTaskList(props: {
  rows: SessionRow[];
  list: (folder: string) => DelegatedListProps;
  readOnly?: boolean;
  hoverCardPlacement?: "left-start" | "right-start";
}) {
  const folderOf = (id: string) => props.rows.find(row => row.id === id)?.folder ?? "";
  const base = (): DelegatedListProps => ({ ...props.list(props.rows[0]?.folder ?? ""), carpetaDe: undefined });
  return <Sessions {...base()} card hoverCardPlacement={props.hoverCardPlacement} sessions={props.rows} includeArchived readOnly={props.readOnly}
    groupByAuthor={false} groupByHandler={false} hideFolder
    projectOf={row => row.folder ?? ""}
    destinosDe={row => props.list(row.folder ?? "").destinos}
    onPick={id => props.list(folderOf(id)).onPick(id)}
    onDelete={(id, members) => props.list(folderOf(id)).onDelete(id, members)}
    onMove={(id, to) => props.list(folderOf(id)).onMove(id, to)}
    onEtapa={(id, stage) => props.list(folderOf(id)).onEtapa(id, stage)}
    onRenombrar={(id, title) => props.list(folderOf(id)).onRenombrar(id, title)}
    onPin={base().onPin ? (id, pinned) => props.list(folderOf(id)).onPin?.(id, pinned) : undefined} />;
}

export function DelegatedLaunch(props: {
  reference: SenderTask;
  rows: SessionRow[];
  list: (folder: string) => DelegatedListProps;
  loading: boolean;
  error?: unknown;
}) {
  const row = () => props.rows.find(row => row.id === props.reference.task);
  const kind = () => launchKindOfRow(row());
  return <div data-delegated-launch={props.reference.task} data-launch-kind={kind()} class={cn("my-2 min-w-0", kind() === "subtask" && "border-l border-border pl-2")}>
    <Show when={row() || !props.loading} fallback={<DelegatedSkeleton />}>
      <Show when={row()} fallback={<DelegatedReference id={props.reference.task} title={readableSessionTitle(props.reference.title)} provider={props.reference.provider} model={props.reference.model} />}>
        {(resolved) => <DelegatedTaskList rows={launchCardRows(props.rows, resolved())} list={props.list} />}
      </Show>
      <Show when={!row() && props.error}><p class="m-0 px-2 pt-1 text-xs text-neutral-500">{t("chat.delegation.failed")}</p></Show>
    </Show>
  </div>;
}

/** La lista de delegadas, en la pestaña Subtareas del panel de la tarea: cabecera de 38 px con el total y el filtro. */
export function DelegatedPanel(props: {
  model: () => DelegatedPanelModel | undefined;
  onOpenSubtask?: (folder: string, id: string) => void;
  /** Inside a tab of the task panel: the tab closes it, so no close button of its own. */
  embedded?: boolean;
}) {
  const [all, setAll] = createSignal(false);
  const data = () => props.model();
  createEffect(on(() => data()?.context, () => setAll(false)));
  const rows = () => {
    const model = data();
    return model ? delegatedRailRows(model.rows, true, model.live, model.approvals) : [];
  };
  const active = () => rows().filter(row => taskPriority(delegatedAttention([row], data()?.live ?? [], data()?.approvals ?? [])));
  // «Activas» son solo las que te necesitan o siguen trabajando, sin sus madres de contexto.
  const shown = () => all() ? rows() : active();
  return <>
    <div class={cn("flex shrink-0 items-center justify-between gap-2 border-b border-border px-2", HEADER_HEIGHT)} aria-label={t("chat.delegation.heading")}>
      <span class="min-w-0 truncate text-xs font-medium">{t("chat.delegation.total", { count: rows().length })}</span>
      <div class="flex shrink-0 items-center gap-1" role="group" aria-label={t("chat.delegation.filter")}>
        <Button size="sm" variant="ghost" class="h-6 px-2 text-xs aria-pressed:bg-surface-muted aria-pressed:text-neutral-950" aria-pressed={!all()} onClick={() => setAll(false)}>{t("chat.delegation.activity")}</Button>
        <Button size="sm" variant="ghost" class="h-6 px-2 text-xs aria-pressed:bg-surface-muted aria-pressed:text-neutral-950" aria-pressed={all()} onClick={() => setAll(true)}>{t("chat.delegation.all")}</Button>
        <Show when={!props.embedded && data()?.onDismiss}>
          <Button size="iconCompact" variant="ghost" class="size-6 text-neutral-500" title={t("chat.delegation.close_panel")} aria-label={t("chat.delegation.close_panel")} onClick={() => data()?.onDismiss()}>
            <X size={14} />
          </Button>
        </Show>
      </div>
    </div>
    <div data-delegated-list class="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2 pb-3">
      <Show when={data()?.error}>{error => <><StatusNote status={statusFromFailure(asFailure(error()))} /><Button variant="ghost" size="sm" onClick={() => data()?.onRetry()}>{t("chat.delegation.retry")}</Button></>}</Show>
      <Show when={shown().length} fallback={data()?.loading ? <DelegatedSkeleton /> : <p class="m-0 px-2 py-3 text-xs text-neutral-500">{t("chat.delegation.idle")}</p>}>
        <DelegatedTaskList rows={shown()} hoverCardPlacement="left-start" list={folder => {
          const model = data();
          return { ...model!.list(folder), onPick: id => {
            if (props.onOpenSubtask) {
              props.onOpenSubtask(folder, id);
              return;
            }
            model!.onDismiss();
            model!.list(folder).onPick(id);
          } };
        }} />
      </Show>
    </div>
  </>;
}
