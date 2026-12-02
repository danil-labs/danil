import Check from "lucide-solid/icons/check";
import ChevronDown from "lucide-solid/icons/chevron-down";
import ChevronUp from "lucide-solid/icons/chevron-up";
import GripVertical from "lucide-solid/icons/grip-vertical";
import SlidersHorizontal from "lucide-solid/icons/sliders-horizontal";
import { createMemo, For, Show } from "solid-js";
import { Button } from "../../../ui/src/Button";
import { t } from "../../../ui/src/lib/i18n";
import { createPointerDrag, type DragPoint } from "../../../ui/src/lib/pointer-drag";
import { cn } from "../../../ui/src/lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "../../../ui/src/Popover";
import { Pressable } from "../../../ui/src/Pressable";
import {
  isRailLayoutCustomized,
  moveRailSection,
  moveRailSectionTo,
  RAIL_LAYOUT_KEY,
  railLayout,
  registeredRailSections,
  resetRailLayout,
  resolvedRailSections,
  toggleRailSectionVisible,
  type RailDropPosition,
} from "./rail-layout";

const MOVE_BUTTON =
  "grid size-6 shrink-0 place-items-center rounded-sm text-neutral-500 outline-none hover:bg-neutral-200 hover:text-neutral-950 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-neutral-500";

type RailDropTarget = {
  targetId: string;
  position: RailDropPosition;
};

/**
 * Customizer for the left rail in the sidebar utility row (`data-personalize`).
 * Lets people show, hide, and reorder core sections (Inbox, Danil Bots,
 * Proyectos, Tareas) and feature/plugin items registered via `registerRailSection`.
 */
export function RailOrganizerMenu(props: { layoutKey?: string; hidden?: readonly string[] }) {
  const key = () => props.layoutKey ?? RAIL_LAYOUT_KEY;
  // Lo que el plan no enseña tampoco se ofrece aquí: mostrarlo no lo haría aparecer en el riel.
  const sections = createMemo(() => resolvedRailSections(key()).filter((section) => !props.hidden?.includes(section.id)));
  const customized = createMemo(() =>
    isRailLayoutCustomized(railLayout(key()), registeredRailSections()),
  );

  let popoverContentRef: HTMLElement | undefined;
  let listRef: HTMLUListElement | undefined;

  const locateDrop = (point: DragPoint, draggedId: string): RailDropTarget | null => {
    if (!listRef) return null;
    const rows = [...listRef.querySelectorAll<HTMLElement>("[data-rail-organizer-item]")];
    if (rows.length === 0) return null;

    let hit: { id: string; position: RailDropPosition } | null = null;
    for (const row of rows) {
      const id = row.getAttribute("data-rail-organizer-item");
      if (!id) continue;
      const rect = row.getBoundingClientRect();
      if (point.y >= rect.top && point.y <= rect.bottom) {
        hit = { id, position: point.y < rect.top + rect.height / 2 ? "before" : "after" };
        break;
      }
    }
    if (!hit) {
      const firstRect = rows[0].getBoundingClientRect();
      const lastRect = rows[rows.length - 1].getBoundingClientRect();
      if (point.y < firstRect.top) {
        const id = rows[0].getAttribute("data-rail-organizer-item");
        if (id) hit = { id, position: "before" };
      } else if (point.y > lastRect.bottom) {
        const id = rows[rows.length - 1].getAttribute("data-rail-organizer-item");
        if (id) hit = { id, position: "after" };
      } else {
        // Pointer sits inside the gap between two rows: snap to the nearest row edge.
        let nearest: { id: string; distance: number; position: RailDropPosition } | null = null;
        for (const row of rows) {
          const id = row.getAttribute("data-rail-organizer-item");
          if (!id) continue;
          const rect = row.getBoundingClientRect();
          const mid = rect.top + rect.height / 2;
          const distance = Math.abs(point.y - mid);
          if (!nearest || distance < nearest.distance) {
            nearest = { id, distance, position: point.y < mid ? "before" : "after" };
          }
        }
        if (nearest) hit = { id: nearest.id, position: nearest.position };
      }
    }
    if (!hit || hit.id === draggedId) return null;

    const ids = sections().map((s) => s.id);
    const fromIndex = ids.indexOf(draggedId);
    const targetIndex = ids.indexOf(hit.id);
    if (fromIndex === -1 || targetIndex === -1) return null;
    if (hit.position === "after" && targetIndex === fromIndex - 1) return null;
    if (hit.position === "before" && targetIndex === fromIndex + 1) return null;
    return { targetId: hit.id, position: hit.position };
  };

  const drag = createPointerDrag<RailDropTarget>({
    scope: key,
    canStart: (id) => sections().some((s) => s.id === id),
    locate: locateDrop,
    drop: (id, destination) => moveRailSectionTo(id, destination.targetId, destination.position, key()),
    scroll: () => (popoverContentRef ? { element: popoverContentRef, axis: "y" } : null),
  });

  return (
    <Popover placement="bottom-end" gutter={4}>
      <PopoverTrigger
        as={(p: object) => (
          <Button
            {...p}
            variant="ghost"
            size="icon"
            class="relative size-7 shrink-0 text-neutral-500"
            aria-haspopup="dialog"
            aria-label={t("shell.rail_organizer.title")}
            title={t("shell.rail_organizer.title")}
            data-personalize=""
          >
            <SlidersHorizontal size={15} aria-hidden="true" />
          </Button>
        )}
      />
      <PopoverContent
        ref={(el: HTMLElement) => {
          popoverContentRef = el;
        }}
        aria-label={t("shell.rail_organizer.title")}
        data-rail-organizer=""
        class="grid max-h-[var(--kb-popper-content-available-height)] w-72 gap-1.5 overflow-y-auto p-2"
        onOpenAutoFocus={(e: Event) => e.preventDefault()}
      >
        <div class="flex items-center justify-between gap-2 px-1.5 pt-0.5">
          <span class="text-xs font-semibold text-neutral-950">
            {t("shell.rail_organizer.title")}
          </span>
          <Show when={customized()}>
            <Pressable
              data-rail-organizer-reset=""
              class="rounded-sm px-1.5 py-0.5 text-caption text-neutral-500 hover:bg-surface-muted hover:text-neutral-950 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-primary"
              onClick={() => resetRailLayout(key())}
            >
              {t("shell.rail_organizer.reset")}
            </Pressable>
          </Show>
        </div>

        <ul
          ref={listRef}
          role="list"
          aria-label={t("shell.rail_organizer.sections")}
          class="m-0 grid list-none gap-0.5 p-0"
        >
          <For each={sections()}>
            {(section) => {
              const title = () => section.descriptor.label();
              const isDragging = () => drag.source() === section.id;
              const dropPosition = () => {
                const dest = drag.destination();
                return dest && dest.targetId === section.id ? dest.position : null;
              };
              return (
                <li
                  data-rail-organizer-item={section.id}
                  data-dragging={isDragging() ? "true" : undefined}
                  data-drop-indicator={dropPosition() ?? undefined}
                  class={cn(
                    "group/organizer-row relative flex items-center gap-1 rounded-md px-1 py-1 transition-opacity hover:bg-surface-muted",
                    isDragging() && "opacity-45",
                  )}
                >
                  <Show when={dropPosition()}>
                    {(pos) => (
                      <span
                        aria-hidden="true"
                        data-rail-drop-line={pos()}
                        class={cn(
                          "pointer-events-none absolute inset-x-1.5 z-10 h-[2px] rounded-full bg-primary",
                          pos() === "before" ? "-top-[1px]" : "-bottom-[1px]",
                        )}
                      />
                    )}
                  </Show>

                  <span
                    data-rail-organizer-handle={section.id}
                    aria-hidden="true"
                    onPointerDown={(e) => drag.start(section.id, e)}
                    class={cn(
                      "grid size-5 shrink-0 touch-none select-none place-items-center rounded-sm text-neutral-500 transition-opacity",
                      isDragging()
                        ? "cursor-grabbing text-neutral-950 opacity-100"
                        : "cursor-grab opacity-40 group-hover/organizer-row:text-neutral-700 group-hover/organizer-row:opacity-100 active:cursor-grabbing",
                    )}
                  >
                    <GripVertical size={14} aria-hidden="true" />
                  </span>

                  <Pressable
                    role="switch"
                    aria-checked={section.visible}
                    aria-label={
                      section.visible
                        ? t("shell.rail_organizer.hide", { name: title() })
                        : t("shell.rail_organizer.show", { name: title() })
                    }
                    disabled={!section.canHide}
                    data-rail-organizer-toggle={section.id}
                    class="flex min-w-0 flex-1 items-center gap-2 rounded-sm px-1 py-0.5 text-left text-ui outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50"
                    onClick={() => toggleRailSectionVisible(section.id, key())}
                  >
                    <span
                      aria-hidden="true"
                      class={cn(
                        "grid size-3.5 shrink-0 place-items-center rounded-[3px] border transition-colors",
                        section.visible
                          ? "border-neutral-950 bg-neutral-950 text-surface-raised"
                          : "border-neutral-500 bg-transparent",
                      )}
                    >
                      <Show when={section.visible}>
                        <Check size={10} stroke-width={3} />
                      </Show>
                    </span>
                    <span
                      class={cn(
                        "min-w-0 flex-1 truncate",
                        section.visible ? "font-medium text-neutral-950" : "text-neutral-500",
                      )}
                    >
                      {title()}
                    </span>
                    <Show when={section.descriptor.source === "plugin"}>
                      <span class="shrink-0 rounded-sm bg-neutral-200 px-1.5 py-0.5 text-2xs font-medium text-neutral-700">
                        {t("shell.rail_organizer.plugin_badge")}
                      </span>
                    </Show>
                  </Pressable>

                  <div class="flex shrink-0 items-center gap-0.5 opacity-30 transition-opacity group-hover/organizer-row:opacity-100 group-focus-within/organizer-row:opacity-100">
                    <Pressable
                      class={MOVE_BUTTON}
                      data-rail-organizer-up={section.id}
                      aria-label={t("shell.rail_organizer.move_up", { name: title() })}
                      title={t("shell.rail_organizer.move_up", { name: title() })}
                      disabled={!section.canMoveUp}
                      onClick={() => moveRailSection(section.id, "up", key())}
                    >
                      <ChevronUp size={13} aria-hidden="true" />
                    </Pressable>
                    <Pressable
                      class={MOVE_BUTTON}
                      data-rail-organizer-down={section.id}
                      aria-label={t("shell.rail_organizer.move_down", { name: title() })}
                      title={t("shell.rail_organizer.move_down", { name: title() })}
                      disabled={!section.canMoveDown}
                      onClick={() => moveRailSection(section.id, "down", key())}
                    >
                      <ChevronDown size={13} aria-hidden="true" />
                    </Pressable>
                  </div>
                </li>
              );
            }}
          </For>
        </ul>
      </PopoverContent>
    </Popover>
  );
}
