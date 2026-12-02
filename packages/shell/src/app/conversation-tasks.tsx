import { For, Show, Suspense, createEffect, createMemo, createSignal, type Accessor, type JSX, type Setter } from "solid-js";
import { type ActiveViewStore } from "../../../ui/src/lib/activeView.ts";
import { type DragPoint } from "../../../ui/src/lib/pointer-drag.ts";
import { moviendoHueco } from "../../../ui/src/lib/sites";
import { taskSideLayout, taskSideUsesSplitWidth, type TaskFiles } from "../../../ui/src/lib/taskFiles.ts";
import { cn } from "../../../ui/src/lib/utils";
import SearchPanel from "../../../features/chat/src/components/SearchPanel";
import { DelegatedPanel, type DelegatedPanelModel } from "../../../features/projects/src/screens/DelegatedTasks";
import { type SearchSurface } from "../../../features/chat/src/screens/ThreadSearch.tsx";
import { taskSideWidth } from "../../../features/code/src/screens/TaskFilesRow";
import { createDockMotion, isCompactDock, TaskSideShell } from "../../../features/code/src/screens/TaskSide";
import { type SessionRow } from "../../../features/projects/src/screens/Sessions.tsx";
import { BELOW_LOCATION } from "../../../host/src/window";
import { visoresDeCodigo } from "../featureSlots";
import ArtifactDrawer from "../shell/ArtifactDrawer";
import { UsagePanel } from "../shell/UsageTool";
import type { createUsage } from "../shell/usage";
import { TaskFilesCard } from "./lazy-screens";
import SubtaskSidePanel from "./SubtaskSidePanel";

export type CeldasDeTareasDeps = {
  PanelDeChat: (pp: { sesion: string | null; proyecto?: string | null; soloLectura?: boolean; inline?: boolean }) => JSX.Element;
  activeView: ActiveViewStore;
  agent: Accessor<string>;
  anchoDeArchivos: Accessor<number>;
  anchoDelArbol: Accessor<number>;
  archivoBorrado: (session: string, arbol: string, ruta: string) => void;
  archivoMovido: (session: string, arbol: string, desde: string, hasta: string) => void;
  archivosDeTarea: TaskFiles;
  arrastrando: Accessor<string | null>;
  compacta: Accessor<boolean>;
  consumo: ReturnType<typeof createUsage>;
  cursor: Accessor<DragPoint | null>;
  delegatedPanels: Accessor<Map<string, () => DelegatedPanelModel>>;
  editorDeletionLocked: (id: string) => boolean;
  exportarChat: (id: string, proyecto: string) => Promise<void>;
  filaDe: (id: string) => SessionRow | undefined;
  searchSurfaces: Accessor<Map<string, SearchSurface>>;
  setSettings: Setter<string | null>;
  tituloArrastrado: (id: string) => string;
  vivas: Accessor<string[]>;
  workspaceActivo: Accessor<string | null>;
};

export function createCeldasDeTareas(deps: CeldasDeTareasDeps) {
  const { PanelDeChat, activeView, agent, anchoDeArchivos, anchoDelArbol, archivoBorrado, archivoMovido, archivosDeTarea, arrastrando, compacta, consumo, cursor, delegatedPanels, editorDeletionLocked, exportarChat, filaDe, searchSurfaces, setSettings, tituloArrastrado, vivas, workspaceActivo } = deps;

  const activeTaskId = createMemo(() => {
    const current = activeView.view();
    return current.kind === "task" ? current.sessionId : null;
  });

  const CeldasDeTareas = () => (
    <>
      <Show when={arrastrando() !== null && cursor() !== null}>
        <div
          aria-hidden="true"
          class="pointer-events-none fixed z-[60] max-w-[220px] truncate rounded-sm border border-border-strong bg-surface-raised px-2 py-1 text-sm font-medium text-neutral-950 shadow-md"
          style={{
            left: `${cursor()!.x + 12}px`,
            top: `${cursor()!.y + 12}px`,
          }}
        >
          {tituloArrastrado(arrastrando()!)}
        </div>
      </Show>

      <Show when={activeTaskId()} keyed>
        {(id) => (
          <div class="col-start-1 row-start-1 flex min-h-0 min-w-0 flex-col" data-active-view="task">
            <PanelDeChat
              sesion={id}
              proyecto={activeView.taskProject(id) ?? ""}
            />
          </div>
        )}
      </Show>

      {/* Unified docked side panel of each recently visited task, below the fixed top bar: it smoothly
          pushes the main chat (zero overlays), is lazy-mounted when first opened and hidden while inactive. */}
      <For each={activeView.recentTasks()}>
        {(entry) => {
          const panel = () => archivosDeTarea.panel(entry.id);
          const [usado, setUsado] = createSignal(false);
          createEffect(() => { if (panel().dock !== "none") setUsado(true); });
          const narrow = () => compacta();
          const layout = () => taskSideLayout(panel(), narrow());
          const tabVisible = () => activeTaskId() === entry.id;
          const visible = () => layout() !== "closed" && tabVisible();
          const renderedDock = createDockMotion(() => panel().dock, visible);
          const isSubtask = () => renderedDock() === "subtask";
          const isCompact = () => isCompactDock(renderedDock());
          const isFullWidth = () => layout() === "files-expanded" || layout() === "subtask-full" || layout() === "panel-full";
          const ancho = () => {
            if (!visible()) return "0px";
            if (isFullWidth()) return "100%";
            return taskSideWidth(layout(), taskSideUsesSplitWidth(panel()), anchoDeArchivos(), anchoDelArbol());
          };
          const delegatedModel = () => delegatedPanels().get(`${workspaceActivo()}/${entry.id}`)?.();
          const projectOf = () => activeView.taskProject(entry.id) ?? "";
          return (
            <div
              data-task-side-drawer=""
              data-open={visible() ? "true" : "false"}
              aria-hidden={!visible() ? "true" : undefined}
              class={cn(
                "col-start-1 row-start-1 pointer-events-none z-10 flex min-h-0 min-w-0 justify-self-end overflow-hidden",
                isSubtask() ? "pt-[38px]" : BELOW_LOCATION,
                isCompact() && "items-start",
                visible() ? "translate-x-0 opacity-100 *:pointer-events-auto" : "translate-x-3 opacity-0",
                !tabVisible() && "hidden",
                !moviendoHueco() && "transition-[width,opacity,transform] duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
              )}
              style={{ width: ancho() }}
            >
              <Show when={usado()}>
                <TaskSideShell
                  dock={renderedDock()}
                  layout={layout()}
                  onDismiss={() => archivosDeTarea.closeDock(entry.id)}
                  subtaskSlot={
                    <SubtaskSidePanel
                      model={delegatedModel}
                      subtask={panel().subtask}
                      live={vivas()}
                      filaDe={filaDe}
                      onClose={() => archivosDeTarea.closeDock(entry.id)}
                      renderThread={(target) => <PanelDeChat sesion={target.session} proyecto={target.project} inline />}
                    />
                  }
                  searchSlot={searchSurfaces().get(entry.id) ? <SearchPanel surface={searchSurfaces().get(entry.id)!} /> : undefined}
                  delegatedSlot={
                    <DelegatedPanel
                      model={delegatedModel}
                      onOpenSubtask={(folder, id) => archivosDeTarea.openSubtask(entry.id, { project: folder, session: id })}
                    />
                  }
                  usageSlot={
                    <UsagePanel
                      usage={consumo}
                      agent={agent()}
                      onManage={() => { archivosDeTarea.closeDock(entry.id); setSettings("proveedores-ia"); }}
                      onClose={() => archivosDeTarea.closeDock(entry.id)}
                    />
                  }
                  artifactSlot={
                    <Show when={panel().artifact}>
                      {(artifact) => (
                        <ArtifactDrawer
                          artifact={artifact()}
                          visible={visible() && panel().dock === "artifact"}
                          expanded={panel().expanded}
                          expandedOnly={narrow()}
                          onExpand={(next) => archivosDeTarea.setExpanded(entry.id, next)}
                          onClose={() => archivosDeTarea.closeArtifact(entry.id)}
                        />
                      )}
                    </Show>
                  }
                >
                  <Suspense fallback={null}>
                    <TaskFilesCard
                      visores={visoresDeCodigo}
                      project={projectOf()}
                      session={entry.id}
                      files={archivosDeTarea}
                      visible={visible() && panel().dock === "files"}
                      readOnly={editorDeletionLocked(entry.id)}
                      expandedOnly={narrow()}
                      onSaved={() => window.dispatchEvent(new CustomEvent("harness:copia"))}
                      onExportChat={() => exportarChat(entry.id, projectOf())}
                      onMoved={archivoMovido}
                      onRemoved={archivoBorrado}
                    />
                  </Suspense>
                </TaskSideShell>
              </Show>
            </div>
          );
        }}
      </For>
    </>
  );
  return { CeldasDeTareas };
}
