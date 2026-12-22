import { For, Show, Suspense, createEffect, createMemo, createSignal, type Accessor, type JSX, type Setter } from "solid-js";
import { type ActiveViewStore } from "../../../ui/src/lib/activeView.ts";
import { panelAddressSuggestions } from "../../../ui/src/lib/taskLinks.ts";
import { type DragPoint } from "../../../ui/src/lib/pointer-drag.ts";
import { filesTabActive, taskSideLayout, taskSideUsesSplitWidth, type TaskFiles } from "../../../ui/src/lib/taskFiles.ts";
import { type DelegatedPanelModel, workingSubtasks } from "../../../features/projects/src/screens/DelegatedToolbar";
import { type SearchSurface } from "../../../features/chat/src/screens/ThreadSearch.tsx";
import { taskSideWidth } from "../../../features/code/src/screens/TaskFilesRow";
import { createDockMotion, isCompactDock, TaskSideDrawer, TaskSideShell } from "../../../features/code/src/screens/TaskSide";
import { type SessionRow } from "../../../features/projects/src/screens/Sessions.tsx";
import { visoresDeCodigo } from "../featureSlots";
import type { createUsage } from "../shell/usage";
import { ArtifactDrawer, BrowserScreen, DelegatedPanel, SearchPanel, SubtaskSidePanel, TaskFilesCard, TaskToolDock, TerminalScreen, UsagePanel } from "./lazy-screens";

export type CeldasDeTareasDeps = {
  PanelDeChat: (pp: { sesion: string | null; proyecto?: string | null; soloLectura?: boolean; inline?: boolean }) => JSX.Element;
  activeView: ActiveViewStore;
  /** «Pregúntale al agente» from the Browser: the text goes to the task's composer, unsent. */
  askAgent: (text: string) => void;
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
  /** Links the chat of a task mentioned, for the launcher of its panel. */
  linksOf: (id: string) => string[];
  searchSurfaces: Accessor<Map<string, SearchSurface>>;
  setSettings: Setter<string | null>;
  tituloArrastrado: (id: string) => string;
  vivas: Accessor<string[]>;
  workspaceActivo: Accessor<string | null>;
};

export function createCeldasDeTareas(deps: CeldasDeTareasDeps) {
  const { PanelDeChat, activeView, askAgent, agent, anchoDeArchivos, anchoDelArbol, archivoBorrado, archivoMovido, archivosDeTarea, arrastrando, compacta, consumo, cursor, delegatedPanels, editorDeletionLocked, exportarChat, filaDe, linksOf, searchSurfaces, setSettings, tituloArrastrado, vivas, workspaceActivo } = deps;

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

      {/* Docked side panel of each recently visited task, below the fixed top bar: the tabbed tool panel
          (or search, usage, an artifact) smoothly pushes the main chat (zero overlays), is lazy-mounted
          when first opened and hidden while inactive. */}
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
          const isCompact = () => isCompactDock(renderedDock());
          const isFullWidth = () => layout() === "files-expanded" || layout() === "panel-full";
          const ancho = () => {
            if (!visible()) return "0px";
            if (isFullWidth()) return "100%";
            return taskSideWidth(layout(), taskSideUsesSplitWidth(panel()), anchoDeArchivos(), anchoDelArbol());
          };
          const delegatedModel = () => delegatedPanels().get(`${workspaceActivo()}/${entry.id}`)?.();
          const projectOf = () => activeView.taskProject(entry.id) ?? "";
          return (
            <TaskSideDrawer visible={visible()} layout={layout()} tabVisible={tabVisible()} compact={isCompact()} width={ancho()}>
              <Show when={usado()}>
                <TaskSideShell
                  dock={renderedDock()}
                  layout={layout()}
                  onDismiss={() => archivosDeTarea.closeDock(entry.id)}
                  searchSlot={searchSurfaces().get(entry.id) ? <SearchPanel surface={searchSurfaces().get(entry.id)!} /> : undefined}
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
                    <TaskToolDock
                      files={archivosDeTarea}
                      panelKey={entry.id}
                      project={projectOf()}
                      session={entry.id}
                      visible={visible() && panel().dock === "files"}
                      narrow={narrow()}
                      working={workingSubtasks(delegatedModel())}
                      links={() => linksOf(entry.id)}
                      onExportChat={() => exportarChat(entry.id, projectOf())}
                      filesCard={(actionsMount) => (
                        <Suspense fallback={null}>
                          <TaskFilesCard
                            actionsMount={actionsMount}
                            visores={visoresDeCodigo}
                            project={projectOf()}
                            session={entry.id}
                            files={archivosDeTarea}
                            visible={visible() && panel().dock === "files" && filesTabActive(panel())}
                            readOnly={editorDeletionLocked(entry.id)}
                            onSaved={() => window.dispatchEvent(new CustomEvent("harness:copia"))}
                            onMoved={archivoMovido}
                            onRemoved={archivoBorrado}
                          />
                        </Suspense>
                      )}
                      subtasks={
                        <Show
                          when={panel().subtask}
                          fallback={
                            <DelegatedPanel
                              model={delegatedModel}
                              embedded
                              onOpenSubtask={(folder, id) => archivosDeTarea.openSubtask(entry.id, { project: folder, session: id })}
                            />
                          }
                        >
                          <SubtaskSidePanel
                            model={delegatedModel}
                            subtask={panel().subtask}
                            live={vivas()}
                            filaDe={filaDe}
                            onBack={() => archivosDeTarea.clearSubtask(entry.id)}
                            renderThread={(target) => <PanelDeChat sesion={target.session} proyecto={target.project} inline />}
                          />
                        </Show>
                      }
                      terminal={() => <TerminalScreen workspace={workspaceActivo()} />}
                      browser={() => (
                      <BrowserScreen
                        workspace={workspaceActivo()}
                        suggestions={(typed) => panelAddressSuggestions(typed, panel(), linksOf(entry.id))}
                        onAskAgent={askAgent}
                        onVisit={(url) => archivosDeTarea.rememberPage(entry.id, url)}
                      />
                    )}
                    />
                  </Suspense>
                </TaskSideShell>
              </Show>
            </TaskSideDrawer>
          );
        }}
      </For>
    </>
  );
  return { CeldasDeTareas };
}
