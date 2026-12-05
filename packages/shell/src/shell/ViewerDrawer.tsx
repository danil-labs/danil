import Globe from "lucide-solid/icons/globe";
import Maximize2 from "lucide-solid/icons/maximize-2";
import Minimize2 from "lucide-solid/icons/minimize-2";
import Monitor from "lucide-solid/icons/monitor";
import X from "lucide-solid/icons/x";
import { For, Match, Show, Suspense, Switch, createSignal, lazy } from "solid-js";
import { openMachineScreen } from "../../../host/src/platform";
import { HEADER_HEIGHT } from "../../../host/src/window";
import { createPref } from "../../../session/src/prefs";
import { Button } from "../../../ui/src/Button";
import { Pressable } from "../../../ui/src/Pressable";
import { t } from "../../../ui/src/lib/i18n";
import { corta, moviendoHueco, setMoviendoHueco } from "../../../ui/src/lib/sites";
import { cn } from "../../../ui/src/lib/utils";
import type { ViewerDrawerStore, ViewerEntry } from "../../../ui/src/lib/viewerDrawer";
import { Screen } from "../app/lazy-screens";

// Perezoso como en el visor de código (`featureSlots.tsx`): el sitio solo se baja al abrir uno.
const Sitio = lazy(() => import("../../../features/sites/src/screens/Site"));

const MIN_WIDTH = 340;
const MAX_WIDTH = 1100;
const DEFAULT_WIDTH = 560;

const entryTitle = (entry: ViewerEntry) => {
  if (entry.kind === "screen") return entry.title;
  return entry.url ? corta(entry.url) : t("sites.new_tab");
};

/** Side drawer host for embedded sites, browser views, and remote machine screens. */
export default function ViewerDrawer(props: {
  drawer: ViewerDrawerStore;
  visible: boolean;
}) {
  const [width, setWidth] = createPref("viewerDrawer.width", DEFAULT_WIDTH);
  const [dragging, setDragging] = createSignal(false);

  if (width() < MIN_WIDTH || width() > MAX_WIDTH) {
    setWidth(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, width())));
  }

  const resize = (px: number) =>
    setWidth(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(px))));

  const active = () => props.drawer.activeItem();
  const expanded = () => props.drawer.expanded();
  const tool = "size-6 shrink-0 p-0 text-neutral-500";

  return (
    <Show when={props.drawer.items().length > 0}>
      <Show when={!expanded()}>
        <div class="relative z-40 w-0 shrink-0">
          <div
            role="separator"
            tabindex={0}
            aria-label={t("code.panel.resize")}
            aria-orientation="vertical"
            aria-valuemin={MIN_WIDTH}
            aria-valuemax={MAX_WIDTH}
            aria-valuenow={width()}
            data-dragging={dragging() ? "" : undefined}
            class="group absolute inset-y-0 -left-1.5 flex w-3 cursor-col-resize items-center justify-center bg-transparent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-neutral-500"
            onPointerDown={(event) => {
              event.preventDefault();
              const startX = event.clientX;
              const startWidth = width();
              setDragging(true);
              setMoviendoHueco(true);
              const move = (e: PointerEvent) => resize(startWidth - (e.clientX - startX));
              const release = () => {
                setDragging(false);
                setMoviendoHueco(false);
                window.removeEventListener("pointermove", move);
                window.removeEventListener("pointerup", release);
                window.removeEventListener("pointercancel", release);
              };
              window.addEventListener("pointermove", move);
              window.addEventListener("pointerup", release);
              window.addEventListener("pointercancel", release);
            }}
            onDblClick={() => setWidth(DEFAULT_WIDTH)}
            onKeyDown={(event) => {
              const step = event.key === "ArrowLeft" ? 1 : event.key === "ArrowRight" ? -1 : 0;
              if (!step) return;
              event.preventDefault();
              resize(width() + step * 24);
            }}
          >
            <span
              aria-hidden="true"
              class="pointer-events-none absolute h-full w-px rounded-full bg-border group-hover:bg-primary group-focus-visible:bg-primary group-data-[dragging]:bg-primary"
            />
          </div>
        </div>
      </Show>

      <aside
        data-viewer-drawer=""
        data-viewer-kind={active()?.kind}
        class={cn(
          "flex min-h-0 min-w-0 flex-col overflow-hidden bg-surface",
          expanded()
            ? "absolute inset-0 z-30"
            : "shrink-[1000] border-l border-border max-w-[calc(100%-320px)]",
          !dragging() && !expanded() && "transition-[width] duration-200",
        )}
        style={expanded() ? undefined : { width: `${width()}px`, "min-width": `${MIN_WIDTH}px` }}
      >
        <div
          class={cn("relative flex shrink-0 items-center gap-1 border-b border-border bg-surface-muted px-2", HEADER_HEIGHT)}
          data-viewer-header=""
        >
          <Show
            when={props.drawer.items().length > 1}
            fallback={
              <Show when={active()}>
                {(item) => (
                  <div class="flex min-w-0 flex-1 items-center gap-1.5">
                    <Show when={item().kind === "screen"} fallback={<Globe size={14} class="shrink-0 text-neutral-500" />}>
                      <Monitor size={14} class="shrink-0 text-neutral-500" />
                    </Show>
                    <span
                      data-viewer-title=""
                      title={entryTitle(item())}
                      class="min-w-0 flex-1 truncate text-label font-semibold text-neutral-950"
                    >
                      {entryTitle(item())}
                    </span>
                  </div>
                )}
              </Show>
            }
          >
            <div class="flex h-full min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              <For each={props.drawer.items()}>
                {(item) => {
                  const isActive = () => props.drawer.activeId() === item.id;
                  const title = () => entryTitle(item);
                  return (
                    <div
                      data-viewer-item={item.id}
                      class={cn(
                        "group flex h-6 max-w-[200px] shrink-0 items-center gap-1 rounded-sm pr-0.5 pl-1.5 text-label",
                        isActive()
                          ? "bg-surface font-semibold text-neutral-950 shadow-xs"
                          : "font-medium text-neutral-500 hover:bg-neutral-950/5 hover:text-neutral-950",
                      )}
                    >
                      <Pressable
                        class="flex min-w-0 items-center gap-1.5"
                        onClick={() => props.drawer.activate(item.id)}
                      >
                        <Show when={item.kind === "screen"} fallback={<Globe size={13} class="shrink-0 text-neutral-500" />}>
                          <Monitor size={13} class="shrink-0 text-neutral-500" />
                        </Show>
                        <span class="min-w-0 truncate">{title()}</span>
                      </Pressable>
                      <Pressable
                        aria-label={t("projects.tabs.close_named", { title: title() })}
                        class={cn(
                          "grid size-4 shrink-0 place-items-center rounded-sm text-neutral-500 hover:bg-neutral-200",
                          !isActive() && "opacity-0 group-hover:opacity-100",
                        )}
                        onClick={(event) => {
                          event.stopPropagation();
                          props.drawer.close(item.id);
                        }}
                      >
                        <X size={12} />
                      </Pressable>
                    </div>
                  );
                }}
              </For>
            </div>
          </Show>

          <div class="ml-auto flex shrink-0 items-center gap-1">
            <Button
              variant="ghost"
              size="iconCompact"
              class={tool}
              title={expanded() ? t("code.panel.collapse") : t("code.panel.expand")}
              aria-label={expanded() ? t("code.panel.collapse") : t("code.panel.expand")}
              onClick={() => props.drawer.setExpanded(!expanded())}
            >
              <Show when={expanded()} fallback={<Maximize2 size={15} />}>
                <Minimize2 size={15} />
              </Show>
            </Button>
            <Show when={active()}>
              {(item) => {
                const label = () => t("projects.tabs.close_named", { title: entryTitle(item()) });
                return (
                  <Button
                    variant="ghost"
                    size="iconCompact"
                    class={tool}
                    title={label()}
                    aria-label={label()}
                    onClick={() => props.drawer.close(item().id)}
                  >
                    <X size={15} />
                  </Button>
                );
              }}
            </Show>
          </div>
        </div>

        <div class="relative min-h-0 flex-1 overflow-hidden bg-surface">
          <For each={props.drawer.items()}>
            {(item) => {
              const isCurrent = () => props.drawer.activeId() === item.id;
              return (
                <div class="absolute inset-0 flex flex-col" classList={{ hidden: !isCurrent() }}>
                  <Switch>
                    <Match when={item.kind === "site" ? item : null}>
                      {(site) => (
                        <Suspense fallback={null}>
                          <Sitio
                            url={site().url}
                            visible={props.visible && isCurrent() && !moviendoHueco()}
                            navegador={site().browser}
                            onNavego={(url) => site().browser && props.drawer.navigate(site().id, url)}
                          />
                        </Suspense>
                      )}
                    </Match>
                    <Match when={item.kind === "screen" ? item : null}>
                      {(screen) => (
                        <Suspense fallback={null}>
                          <Screen open={() => openMachineScreen(screen().machine)} />
                        </Suspense>
                      )}
                    </Match>
                  </Switch>
                </div>
              );
            }}
          </For>
        </div>
      </aside>
    </Show>
  );
}
