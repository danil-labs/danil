import ListFilter from "lucide-solid/icons/list-filter";
import { For, type JSX, Show } from "solid-js";
import { t } from "../../../ui/src/lib/i18n";
import {
  type SidebarView,
  DEFAULT_SIDEBAR_VIEW,
  GROUPINGS,
  SORTS,
  groupingLabel,
  sortLabel,
} from "../../../ui/src/lib/sidebarView";
import { cn } from "../../../ui/src/lib/utils";
import { ITEM_DE_MENU, Popover, PopoverContent, PopoverTrigger } from "../../../ui/src/Popover";
import { Pressable } from "../../../ui/src/Pressable";
import { Button } from "../../../ui/src/Button";

export type SidebarFilterProps = {
  view: SidebarView;
  onChange: (view: SidebarView) => void;
  /** Con una sola máquina, «Por máquina» haría un solo grupo: no se ofrece. */
  machines?: boolean;
  /** El nombre con que el riel enseña al agente filtrado; `view.agent` guarda su clave. */
  agentLabel?: string | null;
};

const renglon = cn(ITEM_DE_MENU, "grid grid-cols-[14px_minmax(0,1fr)_auto] items-center gap-2 py-1");
const titulo = "flex items-center px-2 pt-1.5 pb-0.5 text-caption font-medium text-neutral-500";
const seccion = "px-2 pt-1.5 pb-1 text-xs font-semibold text-neutral-950";

function Radio(props: { on: boolean }) {
  return (
    <span aria-hidden="true" class="grid size-3 place-items-center rounded-full border border-neutral-500">
      <Show when={props.on}><span class="size-1.5 rounded-full bg-neutral-950" /></Show>
    </span>
  );
}

function Opcion(props: {
  on: boolean;
  onSelect: () => void;
  children: JSX.Element;
  aside?: JSX.Element;
}) {
  return (
    <Pressable role="menuitemradio" aria-checked={props.on} class={renglon} onClick={() => props.onSelect()}>
      <Radio on={props.on} />
      <span class="flex min-w-0 items-center gap-1.5 truncate">{props.children}</span>
      <span class="text-caption text-neutral-500 tabular-nums">{props.aside}</span>
    </Pressable>
  );
}

/** Las secciones de «Filtrar y agrupar»: agrupar y ordenar. */
function SidebarFilterSections(props: SidebarFilterProps) {
  const set = (patch: Partial<SidebarView>) => props.onChange({ ...props.view, folders: [], ...patch });

  return (
    <div role="menu" aria-label={t("shell.sidebar.view.trigger")} class="grid gap-0.5">
      <div role="group" aria-label={t("shell.sidebar.view.group")} class="grid gap-0.5">
        <div class={titulo}>{t("shell.sidebar.view.group")}</div>
        <For each={GROUPINGS.filter((g) => g !== "machine" || props.machines || props.view.group === "machine")}>
          {(g) => (
            <Opcion
              on={props.view.group === g}
              onSelect={() => set({ group: g })}
              aside={g === DEFAULT_SIDEBAR_VIEW.group ? t("shell.sidebar.view.default") : undefined}
            >
              {groupingLabel(g)}
            </Opcion>
          )}
        </For>
      </div>

      <span class="my-1 h-px bg-border" />
      <div role="group" aria-label={t("shell.sidebar.view.sort")} class="grid gap-0.5">
        <div class={titulo}>{t("shell.sidebar.view.sort")}</div>
        <For each={SORTS}>
          {(s) => (
            <Opcion
              on={props.view.sort === s}
              onSelect={() => set({ sort: s })}
              aside={s === DEFAULT_SIDEBAR_VIEW.sort ? t("shell.sidebar.view.default") : undefined}
            >
              {sortLabel(s)}
            </Opcion>
          )}
        </For>
      </div>

      <Show when={props.view.agent}>
        {(selectedAgent) => (
          <>
            <span class="my-1 h-px bg-border" />
            <div role="group" aria-label={t("shell.sidebar.view.agent")} class="grid gap-0.5">
              <div class={titulo}>{t("shell.sidebar.view.agent")}</div>
              <Opcion on={false} onSelect={() => set({ agent: null })}>
                {t("shell.sidebar.view.all_agents")}
              </Opcion>
              <Opcion on={true} onSelect={() => set({ agent: null })}>
                {props.agentLabel || selectedAgent()}
              </Opcion>
            </div>
          </>
        )}
      </Show>
    </div>
  );
}

/**
 * Botón «Filtrar y agrupar» junto a la cabecera «Tareas» en el riel izquierdo.
 */
export function TasksFilterMenu(props: SidebarFilterProps) {
  return (
    <Popover placement="bottom-end" gutter={4}>
      <PopoverTrigger
        as={(p: object) => (
          <Button
            type="button"
            variant="chrome"
            size="iconBar"
            muted
            {...p}
            class="relative"
            aria-haspopup="dialog"
            aria-label={t("shell.sidebar.view.trigger")}
            title={t("shell.sidebar.view.trigger")}
            data-sidebar-filter=""
          >
            <ListFilter size={13} aria-hidden="true" />
          </Button>
        )}
      />
      <PopoverContent
        aria-label={t("shell.sidebar.view.trigger")}
        class="grid max-h-[var(--kb-popper-content-available-height)] w-72 gap-0.5 overflow-y-auto p-1.5"
        onOpenAutoFocus={(e: Event) => e.preventDefault()}
      >
        <div class={seccion}>{t("shell.sidebar.view.trigger")}</div>
        <SidebarFilterSections {...props} />
      </PopoverContent>
    </Popover>
  );
}
