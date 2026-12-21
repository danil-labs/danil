import { type Accessor, type JSX, Match, Switch, createEffect, createSignal, onCleanup } from "solid-js";
import { taskSidePanelKind, type TaskDockMode, type TaskSideLayout, type TaskSideMode } from "../../../../ui/src/lib/taskFiles";
import { cn } from "../../../../ui/src/lib/utils";
import { moviendoHueco } from "../../../../ui/src/lib/sites";
import { BELOW_LOCATION } from "../../../../host/src/window";
import { sideResizeCue, type SideResizeCue } from "./TaskFilesRow";

function sideResizeBorderClass(cue: SideResizeCue): string | undefined {
  if (cue === "idle") return undefined;
  return cue === "dragging" ? "border-l-neutral-950/45" : "border-l-neutral-950/30";
}

/** Duration in ms matching the CSS push-drawer transition so closing panels fade/slide before unmounting. */
const PANEL_SLIDE_MS = 240;

/**
 * Keeps the last non-"none" dock rendered while the panel slides closed (`PANEL_SLIDE_MS`),
 * so close transitions animate out smoothly before unmounting heavy child views (e.g. Subtask chat).
 */
export function createDockMotion(dock: Accessor<TaskDockMode>, open: Accessor<boolean>) {
  const [rendered, setRendered] = createSignal<TaskDockMode>(dock());
  let timer: ReturnType<typeof setTimeout> | undefined;
  createEffect(() => {
    const current = dock();
    const isOpen = open();
    clearTimeout(timer);
    if (isOpen && current !== "none") {
      setRendered(current);
      return;
    }
    if (rendered() === "none") return;
    timer = setTimeout(() => setRendered("none"), PANEL_SLIDE_MS);
  });
  onCleanup(() => clearTimeout(timer));
  return rendered;
}

function sideModeOf(dock: TaskDockMode): TaskSideMode {
  if (dock === "search") return "search";
  if (dock === "usage") return "usage";
  if (dock === "artifact") return "artifact";
  return "files";
}

/** True for panels that size to their own content instead of stretching to the full viewport height. */
export const isCompactDock = (dock: TaskDockMode): dock is "search" | "usage" =>
  dock === "search" || dock === "usage";

/** The tabbed tool panel's card (kept mounted while hidden so open tabs survive panel switches). */
function TaskFilesFrame(props: { active: boolean; layout: TaskSideLayout; children: JSX.Element }) {
  const expanded = () => props.layout === "files-expanded";
  const cue = (): SideResizeCue => (props.active && props.layout === "files-split" ? sideResizeCue() : "idle");
  return (
    <section
      data-task-files
      data-task-dock="files"
      data-task-side="files"
      data-task-panel={taskSidePanelKind("files")}
      data-task-layout={props.layout}
      data-resize-cue={cue() !== "idle" ? cue() : undefined}
      class={cn(
        "@container relative mb-3 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-border bg-surface shadow-md transition-colors duration-150",
        expanded() ? "mx-2" : "mr-2 ml-2",
        sideResizeBorderClass(cue()),
        !props.active && "hidden",
      )}
    >
      {props.children}
    </section>
  );
}

/** Full-height card for the artifact drawer (an artifact or a loose external file), same geometry as files. */
function TaskArtifactFrame(props: { layout: TaskSideLayout; children: JSX.Element }) {
  const expanded = () => props.layout === "files-expanded";
  const cue = (): SideResizeCue => (props.layout === "files-split" ? sideResizeCue() : "idle");
  return (
    <section
      data-task-dock="artifact"
      data-task-side="artifact"
      data-task-panel={taskSidePanelKind("artifact")}
      data-task-layout={props.layout}
      data-resize-cue={cue() !== "idle" ? cue() : undefined}
      class={cn(
        "@container relative mb-3 flex min-h-0 min-w-0 flex-1 overflow-hidden rounded-lg border border-border bg-surface shadow-md transition-colors duration-150",
        expanded() ? "mx-2" : "mr-2",
        sideResizeBorderClass(cue()),
      )}
    >
      {props.children}
    </section>
  );
}

/**
 * Dedicated compact, content-height card frame for Search and Usage.
 * Never stretches to full viewport height: grows only as tall as its own content up to a scrollable cap,
 * while living inside the animated push-drawer beside the chat (never overlaying messages).
 */
function TaskCompactPanel(props: {
  dock: "search" | "usage";
  layout: TaskSideLayout;
  onDismiss?: () => void;
  children: JSX.Element;
}) {
  const sideMode = () => sideModeOf(props.dock);
  const cue = (): SideResizeCue => (props.layout === "panel-split" ? sideResizeCue() : "idle");
  createEffect(() => {
    const dismiss = props.onDismiss;
    if (!dismiss) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      dismiss();
    };
    window.addEventListener("keydown", onKeyDown);
    onCleanup(() => window.removeEventListener("keydown", onKeyDown));
  });
  return (
    <section
      data-task-dock={props.dock}
      data-task-side={sideMode()}
      data-task-panel={taskSidePanelKind(sideMode())}
      data-task-layout={props.layout}
      data-resize-cue={cue() !== "idle" ? cue() : undefined}
      class={cn(
        "@container relative mb-3 flex max-h-[min(468px,calc(100%-12px))] min-h-0 w-full flex-col self-start overflow-hidden rounded-lg border border-border bg-surface shadow-md transition-colors duration-150",
        props.layout === "panel-full" ? "mx-2" : "mr-2",
        sideResizeBorderClass(cue()),
      )}
    >
      {props.children}
    </section>
  );
}

/**
 * Orchestrates each docked right-hand panel in its own dedicated component inside the fluid push-drawer:
 * - Tool panel (`children`, the tabs of `TaskToolPanel`): `TaskFilesFrame`, preserved across switches.
 * - Artifact: `TaskArtifactFrame` (full-height card with the artifact drawer).
 * - Search, Usage: `TaskCompactPanel` (compact content-height card, never full-height).
 */
export function TaskSideShell(props: {
  dock: TaskDockMode;
  layout: TaskSideLayout;
  onDismiss?: () => void;
  searchSlot?: JSX.Element;
  usageSlot?: JSX.Element;
  artifactSlot?: JSX.Element;
  children: JSX.Element;
}) {
  return (
    <>
      <TaskFilesFrame active={props.dock === "files"} layout={props.layout}>
        {props.children}
      </TaskFilesFrame>
      <Switch>
        <Match when={props.dock === "artifact"}>
          <TaskArtifactFrame layout={props.layout}>{props.artifactSlot}</TaskArtifactFrame>
        </Match>
        <Match when={props.dock === "search"}>
          <TaskCompactPanel dock="search" layout={props.layout} onDismiss={props.onDismiss}>
            {props.searchSlot}
          </TaskCompactPanel>
        </Match>
        <Match when={props.dock === "usage"}>
          <TaskCompactPanel dock="usage" layout={props.layout} onDismiss={props.onDismiss}>
            {props.usageSlot}
          </TaskCompactPanel>
        </Match>
      </Switch>
    </>
  );
}

/**
 * The sliding drawer that holds a task's docked panel below the location bar: its width pushes the
 * chat aside in step with the row's spacer, and it fades and slides in when it opens.
 */
export function TaskSideDrawer(props: {
  visible: boolean;
  /** False while another view is in front: the drawer stays mounted but hidden. */
  tabVisible: boolean;
  compact: boolean;
  width: string;
  children: JSX.Element;
}) {
  return (
    <div
      data-task-side-drawer=""
      data-open={props.visible ? "true" : "false"}
      aria-hidden={!props.visible ? "true" : undefined}
      class={cn(
        "col-start-1 row-start-1 pointer-events-none z-10 flex min-h-0 min-w-0 justify-self-end overflow-hidden",
        BELOW_LOCATION,
        props.compact && "items-start",
        props.visible ? "translate-x-0 opacity-100 *:pointer-events-auto" : "translate-x-3 opacity-0",
        !props.tabVisible && "hidden",
        !moviendoHueco() && "transition-[width,opacity,transform] duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
      )}
      style={{ width: props.width }}
    >
      {props.children}
    </div>
  );
}
