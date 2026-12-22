import { type JSX, Show, createSignal, onCleanup } from "solid-js";
import { type ActiveViewStore } from "../../../ui/src/lib/activeView.ts";
import { capabilities } from "../../../host/src/platform";
import { isWindows, toggleMaximizeFromHeader } from "../../../host/src/window";
import { ControlesDeVentana } from "./lazy-screens";
import { cn } from "../../../ui/src/lib/utils";
import { moviendoHueco } from "../../../ui/src/lib/sites";

export type ConversacionDeps = {
  CeldasDeContenido: () => JSX.Element;
  CeldasDeTareas: () => JSX.Element;
  activeView: ActiveViewStore;
  panelButtonForDraft: () => JSX.Element;
  panelButtonForTask: (session: () => string) => JSX.Element;
  toolbarForDraft: (visible: () => boolean) => JSX.Element;
  toolbarForTask: (session: () => string, visible: () => boolean) => JSX.Element;
};

export function createConversacion(deps: ConversacionDeps) {
  const { CeldasDeContenido, CeldasDeTareas, activeView, panelButtonForDraft, panelButtonForTask, toolbarForDraft, toolbarForTask } = deps;

  const Conversacion = () => {
    const taskId = () => activeView.sessionId() ?? "";
    const showToolbar = () => {
      const current = activeView.view();
      // El chat con un agente es un borrador como cualquier otro: lleva su barra (subtareas, archivos, búsqueda).
      return current.kind === "task" || current.kind === "draft";
    };

    // How much room the corner takes, so the chat's bar stops just before it.
    const [cornerWidth, setCornerWidth] = createSignal(0);
    const measureCorner = (el: HTMLDivElement) => {
      if (typeof ResizeObserver === "undefined") return;
      const observer = new ResizeObserver(() => setCornerWidth(el.offsetWidth));
      observer.observe(el);
      onCleanup(() => observer.disconnect());
    };

    return (
      <section class="relative flex h-full min-h-0 flex-col overflow-hidden" style={cornerWidth() ? { "--corner-width": `${cornerWidth() - 4}px` } : undefined}>
        <div class="relative grid min-h-0 min-w-0 flex-1 grid-cols-1 grid-rows-1">
          {/* Search and Subtasks: their right edge is the chat card's. With the panel open, `--task-side-inset`
              (the panel plus the gap between the cards) moves them off the panel, sliding in step with it;
              closed, they stop just left of the corner (`--corner-width`). */}
          <div
            data-main-header-controls=""
            data-tauri-drag-region=""
            onDblClick={toggleMaximizeFromHeader}
            class={cn(
              "col-start-1 row-start-1 z-30 flex min-w-0 max-w-full items-center gap-1 self-start justify-self-end pt-1 pr-1",
              "mr-[max(var(--task-side-inset,0px),var(--corner-width,0px))] transition-[margin] duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
              moviendoHueco() && "transition-none",
            )}
          >
            <Show when={showToolbar()}>
              <div data-task-toolbar="" class="min-w-0 max-w-full pt-1 pr-2">
                <Show when={taskId()} fallback={toolbarForDraft(showToolbar)}>
                  {toolbarForTask(taskId, showToolbar)}
                </Show>
              </div>
            </Show>
          </div>
          {/* The window's corner: the panel button never moves. Closed, it ends the chat's bar; open, it ends
              the panel's tab row (which leaves it room) and closes the panel. The native Windows buttons too. */}
          <div
            data-main-corner=""
            data-tauri-drag-region=""
            onDblClick={toggleMaximizeFromHeader}
            class="col-start-1 row-start-1 z-40 flex items-center gap-1 self-start justify-self-end pt-1 pr-1"
          >
            <div ref={measureCorner} class="flex items-center gap-1">
              <Show when={showToolbar()}>
                <div data-panel-corner="" class="pt-1 pr-2">
                  <Show when={taskId()} fallback={panelButtonForDraft()}>
                    {panelButtonForTask(taskId)}
                  </Show>
                </div>
              </Show>
              <Show when={isWindows() && capabilities().nativeWindow}>
                <ControlesDeVentana />
              </Show>
            </div>
          </div>
          <CeldasDeTareas />
          <CeldasDeContenido />
        </div>
      </section>
    );
  };
  return { Conversacion };
}
