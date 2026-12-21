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

/** Width of the docked right pane (shared by the animated spacer and the right panel wrapper). */
const taskFilesWidth = (splitWidth: boolean, fraction: number, treePx: number) =>
  `min(${splitWidth ? `${fraction * 100}%` : `${treePx}px`}, calc(100% - ${CHAT_ROOM}px))`;

/** Width of any docked right panel, giving compact panels (search/subtasks/usage) at least 300 px. */
export const taskSideWidth = (layout: TaskSideLayout, splitWidth: boolean, fraction: number, treePx: number) => {
  const px = layout === "panel-split" ? Math.max(COMPACT_PANEL_MIN, treePx) : treePx;
  return taskFilesWidth(splitWidth, fraction, px);
};

/** Shared fluid push-drawer easing curve so the chat spacer and side panel always move in lockstep. */
const PANEL_SLIDE_TRANSITION = "transition-[width] duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none";

/**
 * The task body layout below the fixed top bar:
 * - "closed": spacer collapses smoothly to `0px`, returning main chat to 100% width.
 * - "files-split" / "panel-split": animated spacer smoothly pushes the main chat aside while a vertical
 *   resize handle separates the chat from the docked right-hand panel; beside the tool panel
 *   ("files-split") the chat becomes a card of its own.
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
      props.onWidth(Math.min(0.7, most / box.width, Math.max(0.32, (box.right - clientX) / box.width)));
    } else {
      props.onTreeWidth(Math.min(Math.min(560, most), Math.max(220, box.right - clientX)));
    }
  };
  return (
    <div ref={row} class="flex h-full min-h-0 min-w-0 flex-col">
      {props.location?.()}
      <div class="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
        <div
          data-chat-card={chatCard() ? "" : undefined}
          class={cn(
            "flex min-h-0 min-w-0 flex-1 flex-col transition-[margin,border-radius] duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
            chatCard() && "mt-[10px] mb-3 ml-2 overflow-hidden rounded-lg border border-border bg-surface shadow-md",
          )}
          classList={{ hidden: replacing() }}>
          {props.chat}
        </div>
        <Show when={splitting()}>
          <div role="separator" tabindex={0} aria-orientation="vertical" aria-label={t("code.panel.resize")}
            data-dragging={dragging() ? "" : undefined}
            class={cn(
              "relative z-40 -mx-1.5 w-3 shrink-0 cursor-ew-resize touch-none outline-none",
              floatingCard() && "mt-[10px] mb-3",
            )}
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
          />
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
