import ChevronDown from "lucide-solid/icons/chevron-down";
import ChevronUp from "lucide-solid/icons/chevron-up";
import Ellipsis from "lucide-solid/icons/ellipsis";
import GripVertical from "lucide-solid/icons/grip-vertical";
import Pin from "lucide-solid/icons/pin";
import PinOff from "lucide-solid/icons/pin-off";
import SlidersHorizontal from "lucide-solid/icons/sliders-horizontal";
import { createMemo, createSignal, For, Show, type Accessor } from "solid-js";
import {
  resolveLocalizedRailLabel,
  type PluginRailItem,
} from "../../../platform-client/src/extensions.ts";
import { KeyedList } from "../../../ui/src/KeyedList";
import { manifiesto, t } from "../../../ui/src/lib/i18n";
import { createPointerDrag, type DragPoint } from "../../../ui/src/lib/pointer-drag";
import { cn } from "../../../ui/src/lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "../../../ui/src/Popover";
import { Pressable } from "../../../ui/src/Pressable";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "../../../ui/src/sidebar";
import {
  isUserPluginRailCustomized,
  movePinnedPluginRailEntry,
  pinPluginRailEntry,
  reorderPinnedPluginRailEntries,
  resetPluginRailPrefs,
  resolvePluginRailForUser,
  unpinPluginRailEntry,
} from "./plugin-rail-store";
import { PluginRailIcon } from "./PluginRailIcon";
import { RailSection } from "./RailSection";

const ITEM_BUTTON_CLASS =
  "h-9 min-h-9 grid-cols-[16px_minmax(0,1fr)_auto] gap-2.5 rounded-md pl-2.5 pr-2.5 text-sm font-medium text-neutral-700 hover:text-neutral-950";

const ICON_ACTION_CLASS =
  "grid size-6 shrink-0 place-items-center rounded-sm text-neutral-500 outline-none hover:bg-neutral-200 hover:text-neutral-950 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-neutral-500";

type DropTarget = { targetKey: string; position: "before" | "after" };

function PluginRailOrganizer(props: { items: readonly PluginRailItem[]; locale: () => string }) {
  const resolved = createMemo(() => resolvePluginRailForUser(props.items));
  const customized = createMemo(() => isUserPluginRailCustomized(props.items));

  let popoverRef: HTMLElement | undefined;
  let pinnedListRef: HTMLUListElement | undefined;

  const locateDrop = (point: DragPoint, draggedKey: string): DropTarget | null => {
    if (!pinnedListRef) return null;
    const rows = [...pinnedListRef.querySelectorAll<HTMLElement>("[data-plugin-pin-row]")];
    if (rows.length === 0) return null;

    let hit: { key: string; position: "before" | "after" } | null = null;
    for (const row of rows) {
      const key = row.getAttribute("data-plugin-pin-row");
      if (!key) continue;
      const rect = row.getBoundingClientRect();
      if (point.y >= rect.top && point.y <= rect.bottom) {
        hit = { key, position: point.y < rect.top + rect.height / 2 ? "before" : "after" };
        break;
      }
    }
    if (!hit || hit.key === draggedKey) return null;
    const keys = resolved().pinned.map((i) => i.key);
    const fromIdx = keys.indexOf(draggedKey);
    const targetIdx = keys.indexOf(hit.key);
    if (fromIdx === -1 || targetIdx === -1) return null;
    if (hit.position === "after" && targetIdx === fromIdx - 1) return null;
    if (hit.position === "before" && targetIdx === fromIdx + 1) return null;
    return { targetKey: hit.key, position: hit.position };
  };

  const drag = createPointerDrag<DropTarget>({
    scope: () => "plugin-rail-pins",
    canStart: (key) => resolved().pinned.some((i) => i.key === key),
    locate: locateDrop,
    drop: (draggedKey, dest) => {
      const keys = resolved().pinned.map((i) => i.key);
      const without = keys.filter((k) => k !== draggedKey);
      const anchor = without.indexOf(dest.targetKey);
      if (anchor === -1) return;
      const insertAt = dest.position === "after" ? anchor + 1 : anchor;
      const next = [...without.slice(0, insertAt), draggedKey, ...without.slice(insertAt)];
      reorderPinnedPluginRailEntries(props.items, next);
    },
    scroll: () => (popoverRef ? { element: popoverRef, axis: "y" } : null),
  });

  return (
    <Popover placement="bottom-end" gutter={4}>
      <PopoverTrigger
        as={(p: object) => (
          <Pressable
            {...p}
            data-plugin-rail-organizer-trigger=""
            class="relative grid size-6 shrink-0 place-items-center rounded-md border-0 bg-transparent p-0 text-neutral-500 transition-colors hover:bg-neutral-200 hover:text-neutral-950 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-primary"
            aria-label={t("shell.sidebar.plugins_manage")}
            title={t("shell.sidebar.plugins_manage")}
          >
            <SlidersHorizontal size={13} aria-hidden="true" />
          </Pressable>
        )}
      />
      <PopoverContent
        ref={(el: HTMLElement) => {
          popoverRef = el;
        }}
        data-plugin-rail-organizer=""
        aria-label={t("shell.sidebar.plugins_manage")}
        class="grid max-h-[var(--kb-popper-content-available-height)] w-72 gap-2 overflow-y-auto p-2"
        onOpenAutoFocus={(e: Event) => e.preventDefault()}
      >
        <div class="flex items-center justify-between gap-2 px-1.5 pt-0.5">
          <span class="text-xs font-semibold text-neutral-950">
            {t("shell.sidebar.plugins_pinned", {
              count: resolved().pinned.length,
              max: resolved().maxPinned,
            })}
          </span>
          <Show when={customized()}>
            <Pressable
              data-plugin-rail-reset=""
              class="rounded-sm px-1.5 py-0.5 text-caption text-neutral-500 hover:bg-surface-muted hover:text-neutral-950 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-primary"
              onClick={() => resetPluginRailPrefs()}
            >
              {t("shell.rail_organizer.reset")}
            </Pressable>
          </Show>
        </div>

        <Show
          when={resolved().pinned.length > 0}
          fallback={
            <p class="m-0 px-1.5 py-1 text-caption text-neutral-500">
              {t("shell.sidebar.plugins_none_pinned")}
            </p>
          }
        >
          <ul ref={pinnedListRef} role="list" class="m-0 grid list-none gap-0.5 p-0">
            <For each={resolved().pinned}>
              {(item, idx) => {
                const name = () => resolveLocalizedRailLabel(item.label, props.locale());
                const isDragging = () => drag.source() === item.key;
                const dropPos = () => {
                  const dest = drag.destination();
                  return dest && dest.targetKey === item.key ? dest.position : null;
                };
                return (
                  <li
                    data-plugin-pin-row={item.key}
                    class={cn(
                      "group/pin-row relative flex items-center gap-1 rounded-md px-1 py-1 hover:bg-surface-muted",
                      isDragging() && "opacity-45",
                    )}
                  >
                    <Show when={dropPos()}>
                      {(pos) => (
                        <span
                          aria-hidden="true"
                          class={cn(
                            "pointer-events-none absolute inset-x-1.5 z-10 h-[2px] rounded-full bg-primary",
                            pos() === "before" ? "-top-[1px]" : "-bottom-[1px]",
                          )}
                        />
                      )}
                    </Show>
                    <span
                      aria-hidden="true"
                      onPointerDown={(e) => drag.start(item.key, e)}
                      class="grid size-5 shrink-0 cursor-grab touch-none select-none place-items-center text-neutral-500 opacity-50 group-hover/pin-row:opacity-100 active:cursor-grabbing"
                    >
                      <GripVertical size={13} aria-hidden="true" />
                    </span>
                    <PluginRailIcon name={item.icon} size={14} class="shrink-0 text-neutral-700" />
                    <span class="min-w-0 flex-1 truncate text-ui font-medium text-neutral-950">
                      {name()}
                    </span>
                    <div class="flex shrink-0 items-center gap-0.5">
                      <Pressable
                        class={ICON_ACTION_CLASS}
                        data-plugin-pin-up={item.key}
                        aria-label={t("shell.rail_organizer.move_up", { name: name() })}
                        disabled={idx() === 0}
                        onClick={() => movePinnedPluginRailEntry(props.items, item.key, "up")}
                      >
                        <ChevronUp size={13} aria-hidden="true" />
                      </Pressable>
                      <Pressable
                        class={ICON_ACTION_CLASS}
                        data-plugin-pin-down={item.key}
                        aria-label={t("shell.rail_organizer.move_down", { name: name() })}
                        disabled={idx() === resolved().pinned.length - 1}
                        onClick={() => movePinnedPluginRailEntry(props.items, item.key, "down")}
                      >
                        <ChevronDown size={13} aria-hidden="true" />
                      </Pressable>
                      <Pressable
                        class={ICON_ACTION_CLASS}
                        data-plugin-unpin={item.key}
                        aria-label={t("shell.sidebar.plugins_unpin", { name: name() })}
                        title={t("shell.sidebar.plugins_unpin", { name: name() })}
                        onClick={() => unpinPluginRailEntry(props.items, item.key)}
                      >
                        <PinOff size={13} aria-hidden="true" />
                      </Pressable>
                    </div>
                  </li>
                );
              }}
            </For>
          </ul>
        </Show>

        <Show when={resolved().more.length > 0}>
          <div class="border-t border-border pt-1.5">
            <div class="flex items-center justify-between px-1.5 pb-1">
              <span class="text-caption font-medium text-neutral-500">
                {t("shell.sidebar.plugins_more")}
              </span>
              <Show when={!resolved().canPinMore}>
                <span class="text-2xs text-neutral-500">
                  {t("shell.sidebar.plugins_max_pinned", { max: resolved().maxPinned })}
                </span>
              </Show>
            </div>
            <ul role="list" class="m-0 grid list-none gap-0.5 p-0">
              <For each={resolved().more}>
                {(item) => {
                  const name = () => resolveLocalizedRailLabel(item.label, props.locale());
                  return (
                    <li
                      data-plugin-more-row={item.key}
                      class="flex items-center gap-1.5 rounded-md px-1.5 py-1 hover:bg-surface-muted"
                    >
                      <PluginRailIcon name={item.icon} size={14} class="shrink-0 text-neutral-500" />
                      <span class="min-w-0 flex-1 truncate text-ui text-neutral-700">
                        {name()}
                      </span>
                      <Pressable
                        class={ICON_ACTION_CLASS}
                        data-plugin-pin={item.key}
                        aria-label={t("shell.sidebar.plugins_pin", { name: name() })}
                        title={
                          resolved().canPinMore
                            ? t("shell.sidebar.plugins_pin", { name: name() })
                            : t("shell.sidebar.plugins_max_pinned", { max: resolved().maxPinned })
                        }
                        disabled={!resolved().canPinMore}
                        onClick={() => pinPluginRailEntry(props.items, item.key)}
                      >
                        <Pin size={13} aria-hidden="true" />
                      </Pressable>
                    </li>
                  );
                }}
              </For>
            </ul>
          </div>
        </Show>
      </PopoverContent>
    </Popover>
  );
}

/**
 * Sección «Plugins» plegable del riel izquierdo:
 * - Dibuja hasta 5 entradas fijadas desde `ui.rail[]` del documento resuelto.
 * - Agrupa el resto en «Más» desplegable.
 * - Permite fijar/desfijar y ordenar por persona sin lógica fija por plugin.
 */
export function PluginRailSection(props: {
  id: string;
  title: string;
  collapsed: boolean;
  onToggle: () => void;
  items: readonly PluginRailItem[];
  isItemActive: (item: PluginRailItem) => boolean;
  badgeCount: (item: PluginRailItem) => number;
  onOpenItem: (item: PluginRailItem) => void;
}) {
  const [moreOpen, setMoreOpen] = createSignal(false);
  const locale = () => manifiesto().codigo;
  const resolved = createMemo(() => resolvePluginRailForUser(props.items));

  const renderEntry = (item: Accessor<PluginRailItem>) => {
    const label = () => resolveLocalizedRailLabel(item().label, locale());
    const active = () => props.isItemActive(item());
    const count = () => {
      const current = item();
      return current.badge ? props.badgeCount(current) : 0;
    };
    return (
      <SidebarMenuItem>
        <SidebarMenuButton
          data-plugin-rail-item={item().key}
          data-plugin-rail-id={item().id}
          isActive={active()}
          selectionMark={false}
          class={ITEM_BUTTON_CLASS}
          aria-current={active() ? "page" : undefined}
          onClick={() => props.onOpenItem(item())}
        >
          <PluginRailIcon name={item().icon} size={16} />
          <span class="truncate">{label()}</span>
          <Show when={count() > 0}>
            <span
              data-plugin-rail-badge={item().key}
              class="ui-sidebar-menu-badge inline-flex min-w-[18px] items-center justify-center rounded-full bg-neutral-200 px-1.5 text-2xs font-semibold text-neutral-950 tabular-nums"
            >
              {count()}
            </span>
          </Show>
        </SidebarMenuButton>
      </SidebarMenuItem>
    );
  };

  return (
    <Show when={props.items.length > 0}>
      <RailSection
        id={props.id}
        title={props.title}
        collapsed={props.collapsed}
        onToggle={props.onToggle}
        dataSidebarPlugins
        actions={<PluginRailOrganizer items={props.items} locale={locale} />}
      >
        <div class="shrink-0 px-2">
          <SidebarMenu>
            <KeyedList each={resolved().pinned} by={(item) => item.key}>
              {(item) => renderEntry(item)}
            </KeyedList>
            <Show when={resolved().more.length > 0}>
              <SidebarMenuItem>
                <SidebarMenuButton
                  data-plugin-rail-more=""
                  selectionMark={false}
                  class={cn(ITEM_BUTTON_CLASS, "text-neutral-500 hover:text-neutral-950")}
                  aria-expanded={moreOpen()}
                  onClick={() => setMoreOpen((open) => !open)}
                >
                  <Ellipsis size={16} aria-hidden="true" />
                  <span class="truncate">{t("shell.sidebar.plugins_more")}</span>
                  <span class="inline-flex items-center gap-1 text-2xs font-medium text-neutral-500 tabular-nums">
                    <span>{resolved().more.length}</span>
                    <ChevronDown
                      size={12}
                      aria-hidden="true"
                      class={cn(
                        "transition-transform duration-150 motion-reduce:transition-none",
                        !moreOpen() && "-rotate-90",
                      )}
                    />
                  </span>
                </SidebarMenuButton>
              </SidebarMenuItem>
              <Show when={moreOpen()}>
                <div class="mt-0.5 pl-2" data-plugin-rail-more-list="">
                  <KeyedList each={resolved().more} by={(item) => item.key}>
                    {(item) => renderEntry(item)}
                  </KeyedList>
                </div>
              </Show>
            </Show>
          </SidebarMenu>
        </div>
      </RailSection>
    </Show>
  );
}
