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

export type SidebarFilterProps = {
  view: SidebarView;
  onChange: (view: SidebarView) => void;
  /** Con una sola máquina, «Por máquina» haría un solo grupo: no se ofrece. */
  machines?: boolean;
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
    </div>
  );
}

/**
 * Botón «Filtrar y agrupar» junto a la cabecera «Tareas» en el riel izquierdo.
 */
export function TasksFilterMenu(props: SidebarFilterProps) {
  const activeCount = () =>
    Number(props.view.group !== DEFAULT_SIDEBAR_VIEW.group)
    + Number((props.view.sort ?? DEFAULT_SIDEBAR_VIEW.sort) !== DEFAULT_SIDEBAR_VIEW.sort);

  return (
    <Popover placement="bottom-end" gutter={4}>
      <PopoverTrigger
        as={(p: object) => (
          <Pressable
            {...p}
            class={cn(
              "relative grid size-6 shrink-0 place-items-center rounded-md border-0 bg-transparent p-0 text-neutral-500 transition-colors hover:bg-neutral-200 hover:text-neutral-950 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-primary data-[expanded]:bg-neutral-200 data-[expanded]:text-neutral-950",
              activeCount() > 0 && "bg-neutral-200 text-neutral-950",
            )}
            aria-haspopup="dialog"
            aria-label={t("shell.sidebar.view.trigger")}
            title={t("shell.sidebar.view.trigger")}
            data-sidebar-filter=""
            data-filter-active={activeCount() > 0 ? "true" : undefined}
          >
            <ListFilter size={13} aria-hidden="true" />
            <Show when={activeCount() > 0}>
              <span
                aria-hidden="true"
                class="pointer-events-none absolute top-0.5 right-0.5 size-1.5 rounded-full bg-primary"
              />
            </Show>
          </Pressable>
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
