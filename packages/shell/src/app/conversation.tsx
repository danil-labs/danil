import { type JSX, Show } from "solid-js";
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
  toolbarForDraft: (visible: () => boolean) => JSX.Element;
  toolbarForTask: (session: () => string, visible: () => boolean) => JSX.Element;
};

export function createConversacion(deps: ConversacionDeps) {
  const { CeldasDeContenido, CeldasDeTareas, activeView, toolbarForDraft, toolbarForTask } = deps;

  const Conversacion = () => {
    const taskId = () => activeView.sessionId() ?? "";
    const showToolbar = () => {
      const current = activeView.view();
      // El chat con un agente es un borrador como cualquier otro: lleva su barra (subtareas, archivos, búsqueda).
      return current.kind === "task" || current.kind === "draft";
    };

    return (
      <section class="relative flex h-full min-h-0 flex-col overflow-hidden">
        <div class="relative grid min-h-0 min-w-0 flex-1 grid-cols-1 grid-rows-1">
          {/* Its right edge is the chat card's: with the panel open, `--task-side-inset` (the panel plus the gap
              between the cards) moves it off the panel, sliding in step with it. */}
          <div
            data-main-header-controls=""
            data-tauri-drag-region=""
            onDblClick={toggleMaximizeFromHeader}
            class={cn(
              "col-start-1 row-start-1 z-30 flex min-w-0 max-w-full items-center gap-1 self-start justify-self-end pt-1 pr-1",
              "mr-[var(--task-side-inset,0px)] transition-[margin] duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
              moviendoHueco() && "transition-none",
            )}
          >
            <Show when={showToolbar()}>
              {/* Barra fija a la derecha de `TaskLocation` (38 px): nunca se mueve al abrir archivos, buscador o hilo dividido. */}
              <div data-task-toolbar="" class="min-w-0 max-w-full pt-1 pr-2">
                <Show when={taskId()} fallback={toolbarForDraft(showToolbar)}>
                  {toolbarForTask(taskId, showToolbar)}
                </Show>
              </div>
            </Show>
            <Show when={isWindows() && capabilities().nativeWindow}>
              {/* The window's own buttons stay in its corner, above the panel too. */}
              <div class="translate-x-[var(--task-side-inset,0px)]">
                <ControlesDeVentana />
              </div>
            </Show>
          </div>
          <CeldasDeTareas />
          <CeldasDeContenido />
        </div>
      </section>
    );
  };
  return { Conversacion };
}
