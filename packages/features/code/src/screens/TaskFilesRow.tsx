import { type JSX, Show, createEffect, createSignal, onCleanup } from "solid-js";
import { t } from "../../../../ui/src/lib/i18n";
import { setMoviendoHueco } from "../../../../ui/src/lib/sites";
import { type TaskSideLayout } from "../../../../ui/src/lib/taskFiles";
import { cn } from "../../../../ui/src/lib/utils";

/** Visual state of the docked right-panel resize seam, consumed by the panel frame's own left border. */
export type SideResizeCue = "idle" | "hover" | "dragging";

const [sideResizeCue, setSideResizeCue] = createSignal<SideResizeCue>("idle");
const activeResizeCues = new Map<symbol, Exclude<SideResizeCue, "idle">>();

function syncSideResizeCue() {
  let next: SideResizeCue = "idle";
  for (const cue of activeResizeCues.values()) {
    if (cue === "dragging") {
      next = "dragging";
      break;
    }
    next = "hover";
  }
  setSideResizeCue(next);
}

function updateSideResizeCue(owner: symbol, cue: SideResizeCue) {
  if (cue === "idle") activeResizeCues.delete(owner);
  else activeResizeCues.set(owner, cue);
  syncSideResizeCue();
}

export { sideResizeCue };

/** The main chat keeps at least 320 px when split side-by-side with a right-hand panel. */
const CHAT_ROOM = 320;
/** Compact panels (search, subtasks list, usage) keep at least 300 px so their headers never cramp. */
const COMPACT_PANEL_MIN = 300;

/** Shared fluid push-drawer easing curve so the chat spacer and side panel always move in lockstep. */
const PANEL_SLIDE_TRANSITION = "transition-[width] duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none";
/** Same duration as the slide: the two cards stay apart until the closing panel is gone. */
const CARDS_LINGER_MS = 240;
/** The gap between the chat card and the panel card, as wide as the window frame's own margin. */
export const CARD_GAP_PX = 12;

/**
 * Width of any docked right panel (shared by the animated spacer and the panel wrapper). The fraction
 * shares out what the gap leaves, so 0.5 is two equal cards; compact panels keep at least 300 px.
 */
export const taskSideWidth = (layout: TaskSideLayout, splitWidth: boolean, fraction: number, treePx: number) => {
  const gap = layout === "files-split" ? CARD_GAP_PX : 0;
  const px = layout === "panel-split" ? Math.max(COMPACT_PANEL_MIN, treePx) : treePx;
  return `min(${splitWidth ? `calc((100% - ${gap}px) * ${fraction})` : `${px}px`}, calc(100% - ${CHAT_ROOM}px))`;
};

/**
 * Beside the tool panel the surface splits in two sibling cards on the window frame: the row marks
 * the surface (`data-split-cards`) and hands the panel's inset to the toolbar (`--task-side-inset`),
 * which sit above it in the shell. Both are DOM marks so no feature has to import the shell.
 */
function markSplitCards(row: HTMLElement, on: boolean, inset: string, full: boolean) {
  row.closest("[data-surface]")?.toggleAttribute("data-split-cards", on);
  const area = row.closest<HTMLElement>("[data-conversacion]");
  area?.style.setProperty("--task-side-inset", on ? inset : "0px");
  // Expanded, the panel's own bar is the only one: the chat's toolbar steps aside.
  area?.toggleAttribute("data-task-side-full", full);
}

/**
 * The task body layout below the fixed top bar:
 * - "closed": spacer collapses smoothly to `0px`, returning main chat to 100% width.
 * - "files-split" / "panel-split": animated spacer smoothly pushes the main chat aside while a vertical
 *   resize handle separates the chat from the docked right-hand panel; beside the tool panel
 *   ("files-split") chat and panel are two sibling cards and the handle lives in the gap between them.
 * - "files-expanded" / "panel-full": hides main chat while keeping the fixed top bar visible.
 */
export default function TaskFilesRow(props: {
  layout: TaskSideLayout;
  /** True when the docked right pane uses proportional fraction width (file viewer tabs or subtask thread); false for fixed px width. */
  splitWidth: boolean;
  width: number;
  treeWidth: number;
  onWidth: (fraction: number) => void;
  onTreeWidth: (px: number) => void;
  /** Fixed 38 px top location bar (machine / project / branch); never moves across modes. */
  location?: () => JSX.Element;
  chat: JSX.Element;
}) {
  let row: HTMLDivElement | undefined;
  let cancelDrag: (() => void) | undefined;
  const cueOwner = Symbol("task-side-resize");
  const [dragging, setDragging] = createSignal(false);
  const [hovered, setHovered] = createSignal(false);
  const [focused, setFocused] = createSignal(false);
  const splitting = () => props.layout === "files-split" || props.layout === "panel-split";
  const floatingCard = splitting;
  const replacing = () => props.layout === "files-expanded" || props.layout === "panel-full";
  // Beside the tool panel the chat is a card too: two cards side by side with a gap.
  const chatCard = () => props.layout === "files-split";
  // The cards outlive the close by one slide, so the panel leaves over the frame and not over the chat.
  const [cards, setCards] = createSignal(chatCard());
  let lingering: ReturnType<typeof setTimeout> | undefined;
  createEffect(() => {
    clearTimeout(lingering);
    if (chatCard()) setCards(true);
    else lingering = setTimeout(() => setCards(false), CARDS_LINGER_MS);
  });
  createEffect(() => {
    if (!row) return;
    const width = taskSideWidth(props.layout, props.splitWidth, props.width, props.treeWidth);
    markSplitCards(row, cards(), chatCard() ? `calc(${width} + ${CARD_GAP_PX}px)` : "0px", replacing());
  });
  onCleanup(() => {
    clearTimeout(lingering);
    if (row) markSplitCards(row, false, "0px", false);
  });
  createEffect(() => {
    if (!splitting()) {
      setHovered(false);
      setFocused(false);
      cancelDrag?.();
      updateSideResizeCue(cueOwner, "idle");
      return;
    }
    updateSideResizeCue(cueOwner, dragging() ? "dragging" : hovered() || focused() ? "hover" : "idle");
  });
  onCleanup(() => {
    cancelDrag?.();
    updateSideResizeCue(cueOwner, "idle");
  });
  const spacerStyle = () => ({
    width: splitting() ? taskSideWidth(props.layout, props.splitWidth, props.width, props.treeWidth) : "0px",
  });
  const move = (clientX: number) => {
    const box = row?.getBoundingClientRect();
    if (!box || box.width === 0) return;
    const most = Math.max(0, box.width - CHAT_ROOM);
    if (props.splitWidth) {
      const gap = chatCard() ? CARD_GAP_PX : 0;
      const shared = box.width - gap;
      props.onWidth(Math.min(0.7, most / shared, Math.max(0.32, (box.right - clientX - gap / 2) / shared)));
    } else {
      props.onTreeWidth(Math.min(Math.min(560, most), Math.max(220, box.right - clientX)));
    }
  };
  return (
    <div ref={row} class="flex h-full min-h-0 min-w-0 flex-col">
      <Show when={!cards()}>{props.location?.()}</Show>
      <div class="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
        <div
          data-chat-card={cards() ? "" : undefined}
          class={cn(
            "flex min-h-0 min-w-0 flex-1 flex-col",
            // Its own top bar (the toolbar of the shell floats over it) and the surface's own background.
            cards() && "work-background overflow-hidden rounded-r-[var(--radius-surface)]",
          )}
          classList={{ hidden: replacing() }}>
          <Show when={cards()}>{props.location?.()}</Show>
          {props.chat}
        </div>
        <Show when={splitting() || cards()}>
          <div role="separator" tabindex={0} aria-orientation="vertical" aria-label={t("code.panel.resize")}
            data-dragging={dragging() ? "" : undefined}
            class={cn(
              "group/seam relative z-40 shrink-0 cursor-ew-resize touch-none outline-none",
              cards() ? "flex items-center justify-center" : "-mx-1.5 w-3",
              !splitting() && "pointer-events-none",
              !cards() && floatingCard() && "mt-[10px] mb-3",
            )}
            style={cards() ? { width: `${CARD_GAP_PX}px` } : undefined}
            onPointerEnter={() => setHovered(true)}
            onPointerLeave={() => {
              if (!dragging()) setHovered(false);
            }}
            onFocus={(event) => {
              try {
                setFocused(event.currentTarget.matches(":focus-visible"));
              } catch {
                setFocused(true);
              }
            }}
            onBlur={() => setFocused(false)}
            onPointerDown={(event) => {
              event.preventDefault();
              const handle = event.currentTarget;
              handle.setPointerCapture?.(event.pointerId);
              setDragging(true);
              setMoviendoHueco(true);
              const follow = (e: PointerEvent) => move(e.clientX);
              const cleanup = () => {
                cancelDrag = undefined;
                setDragging(false);
                setMoviendoHueco(false);
                handle.removeEventListener("pointermove", follow);
                handle.removeEventListener("pointerup", release);
                handle.removeEventListener("pointercancel", release);
              };
              const release = (e: PointerEvent) => {
                cleanup();
                if (e.type === "pointercancel") {
                  setHovered(false);
                  return;
                }
                const box = handle.getBoundingClientRect();
                setHovered(
                  box.width > 0 &&
                  e.clientX >= box.left &&
                  e.clientX <= box.right &&
                  e.clientY >= box.top &&
                  e.clientY <= box.bottom,
                );
              };
              cancelDrag = () => {
                cleanup();
                setHovered(false);
              };
              handle.addEventListener("pointermove", follow);
              handle.addEventListener("pointerup", release);
              handle.addEventListener("pointercancel", release);
            }}
            onDblClick={() => (props.splitWidth ? props.onWidth(0.5) : props.onTreeWidth(280))}
            onKeyDown={(event) => {
              const step = event.key === "ArrowLeft" ? 1 : event.key === "ArrowRight" ? -1 : 0;
              if (!step) return;
              event.preventDefault();
              if (props.splitWidth) props.onWidth(Math.min(0.7, Math.max(0.32, props.width + step * 0.02)));
              else props.onTreeWidth(Math.min(560, Math.max(220, props.treeWidth + step * 20)));
            }}
          >
            <Show when={cards()}>
              {/* The seam between the cards shows its grip only on hover, focus or drag. */}
              <span aria-hidden="true" class={cn(
                "pointer-events-none h-10 w-[3px] rounded-full bg-neutral-950/30 opacity-0 transition-opacity duration-150 group-hover/seam:opacity-100",
                (dragging() || focused()) && "bg-neutral-950/45 opacity-100",
              )} />
            </Show>
          </div>
        </Show>
        {/* Always mounted so CSS smoothly animates 0px <-> panel width on open, switch, and close. */}
        <div
          aria-hidden="true"
          data-panel-spacer=""
          class={cn("shrink-0", !dragging() && PANEL_SLIDE_TRANSITION)}
          style={spacerStyle()}
        />
      </div>
    </div>
  );
}
