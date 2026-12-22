import { type Accessor, For, Show, Suspense, createSignal, lazy, onCleanup, onMount } from "solid-js";
import { Portal } from "solid-js/web";
import { SignalDot } from "../../../../ui/src/SignalDot";
import GitCompare from "lucide-solid/icons/git-compare";
import Globe from "lucide-solid/icons/globe";
import ListTree from "lucide-solid/icons/list-tree";
import X from "lucide-solid/icons/x";
import { Button } from "../../../../ui/src/Button";
import { t } from "../../../../ui/src/lib/i18n";
import { createTaskChanges } from "../queries/taskChanges";
import { cn } from "../../../../ui/src/lib/utils";
import { HEADER_HEIGHT } from "../../../../host/src/window";
import { isPreviewTab, type TaskFiles } from "../../../../ui/src/lib/taskFiles";
import Codigo from "./Code";
import KnIntegrate from "./KnIntegrate";
import VistaPreviaDeTarea from "./TaskPreview";
import VisorDeArchivo, { type Visores } from "./FileViewer";

const PreviewTab = lazy(() => import("../components/PreviewTab"));
import { IconoDeArchivo } from "../../../../ui/src/FileIcon";
import { Pressable } from "../../../../ui/src/Pressable";

const nameOf = (path: string) => path.split("/").pop() ?? path;
const folderOf = (path: string) => path.split("/").slice(0, -1).join("/");
const MARK: Record<string, string> = { A: "text-success-strong", M: "text-warning-strong", D: "text-error-strong", R: "text-info-strong" };

/** The files panel that lives inside a task, beside its chat. */
export default function TaskFilesCard(props: {
  project: string;
  session: string;
  /** Without a task yet: the folder's base files, read from the project, with the base ref they come from. */
  preview?: { baseRef?: string };
  /** Where this panel's state lives when it is not the task's own (the new-task panel of a folder). */
  panelKey?: string;
  files: TaskFiles;
  visible: boolean;
  readOnly?: boolean;
  onSaved: () => void;
  /** The place in the panel's tab row for what this card can save. */
  actionsMount: Accessor<HTMLElement | undefined>;
  onMoved: (session: string, tree: string, from: string, to: string) => void;
  onRemoved: (session: string, tree: string, path: string) => void;
  visores: Visores;
}) {
  const key = () => props.panelKey ?? props.session;
  // Guardar va en la fila de pestañas del panel y no en el buscador, que así se lee entero.
  const [porGuardar, setPorGuardar] = createSignal<number | null>(0);
  const panel = () => props.files.panel(key());
  const hasTabs = () => panel().tabs.length > 0;
  // Narrow, the card shows the tree or the viewer, never both side by side.
  let root: HTMLDivElement | undefined;
  const [narrow, setNarrow] = createSignal(false);
  // What a narrow card shows; the wide card's tree preference stays untouched.
  const [narrowView, setNarrowView] = createSignal<"viewer" | "tree">("viewer");
  onMount(() => {
    if (!root || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setNarrow(entry.contentRect.width < 560));
    observer.observe(root);
    onCleanup(() => observer.disconnect());
  });
  const showViewer = () => hasTabs() && (!narrow() || narrowView() === "viewer");
  const showTree = () => !hasTabs() || (narrow() ? narrowView() === "tree" : panel().tree);
  const treePressed = () => (narrow() ? narrowView() === "tree" : panel().tree);
  const toggleTree = () => (narrow()
    ? setNarrowView((view) => (view === "tree" ? "viewer" : "tree"))
    : props.files.setTree(key(), !panel().tree));
  // A narrow card on the tree keeps the open files' row on top: it is the way back to them.
  const stacked = () => hasTabs() && !showViewer();
  const [toolbarMount, setToolbarMount] = createSignal<HTMLDivElement>();

  const open = (tree: string, path: string, changes: boolean, pinned = false, changed = changes) => {
    props.files.open(key(), { tree, path, changes, changed, pinned });
    if (narrow()) setNarrowView("viewer");
  };

  const activeTab = () => panel().tabs.find((tab) => tab.id === panel().active);
  return (
    <div ref={root} class="relative flex h-full min-h-0 min-w-0 flex-1 overflow-hidden" classList={{ "flex-col": stacked() }}>
      <Show when={porGuardar() !== 0 && !props.preview && props.actionsMount()}>
        {(mount) => (
          <Portal mount={mount()}>
            <KnIntegrate project={props.project} session={props.session} changed={porGuardar()} corto />
          </Portal>
        )}
      </Show>
      <Show when={hasTabs()}>
        <div class="@container flex min-w-0 flex-col" classList={{ "flex-1": !stacked(), "shrink-0": stacked() }}>
          <div class={cn("relative flex shrink-0 items-end bg-surface-muted", HEADER_HEIGHT)}>
            <span aria-hidden="true" class="pointer-events-none absolute inset-x-0 bottom-0 z-0 h-px bg-border" />
            <div class="flex h-full min-w-0 flex-1 items-end gap-0.5 overflow-x-auto overflow-y-hidden px-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="tablist">
              <For each={panel().tabs}>{(tab) => {
                const active = () => panel().active === tab.id;
                const dirty = () => panel().dirty.includes(tab.id);
                const previewTab = () => (isPreviewTab(tab) ? tab : null);
                return (
                  <div role="tab" aria-selected={active()} title={previewTab()?.title ?? tab.path}
                    class={cn("group relative z-10 flex h-full max-w-[200px] shrink-0 cursor-default items-center gap-1.5 pr-1 pl-2 font-mono text-label select-none",
                      active() ? "tab-join font-semibold text-neutral-950" : "font-medium text-neutral-500 hover:bg-neutral-950/5 hover:text-neutral-950")}
                    onClick={() => { props.files.activate(key(), tab.id); setNarrowView("viewer"); }}
                    onDblClick={() => props.files.pin(key(), tab.id)}
                    onAuxClick={() => props.files.close(key(), [tab.id])}>
                    <Show
                      when={previewTab()}
                      fallback={
                        <Show when={tab.changes} fallback={<IconoDeArchivo ruta={tab.path} class="shrink-0 text-neutral-500" />}>
                          <GitCompare size={13} class="shrink-0 text-neutral-500" />
                        </Show>
                      }
                    >
                      <Globe size={13} class="shrink-0 text-neutral-500" />
                    </Show>
                    <span class="min-w-0 truncate" classList={{ italic: !tab.pinned }}>{previewTab()?.title ?? nameOf(tab.path)}</span>
                    <Show when={tab.changes}><span class="shrink-0 font-sans text-caption font-normal text-neutral-500">{t("code.panel.side.changes")}</span></Show>
                    <Pressable aria-label={t("code.panel.tab.close")}
                      class={cn("grid size-5 shrink-0 place-items-center rounded-sm text-neutral-500 hover:bg-neutral-200",
                        !active() && !dirty() && "opacity-0 group-hover:opacity-100")}
                      onClick={(event) => { event.stopPropagation(); props.files.close(key(), [tab.id]); }}>
                      <Show when={dirty()} fallback={<X size={13} />}><SignalDot tone="neutral" /></Show>
                    </Pressable>
                  </div>
                );
              }}</For>
            </div>
            <div class="relative z-10 ml-auto flex min-w-0 max-w-[calc(100%-64px)] items-center self-center gap-1.5 pr-1.5">
              <div ref={setToolbarMount} class="min-w-0 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" classList={{ hidden: stacked() }} />
              <Button variant={treePressed() ? "secondary" : "ghost"} size="iconCompact" class="size-6 shrink-0 p-0 text-neutral-500"
                title={t("code.panel.tree")} aria-label={t("code.panel.tree")} aria-pressed={treePressed()}
                onClick={toggleTree}><ListTree size={15} /></Button>
            </div>
          </div>
          <div class="relative min-h-0 flex-1" classList={{ hidden: stacked() }}>
            <Suspense fallback={null}>
            <For each={panel().tabs}>{(tab) => (
              <div class="absolute inset-0 flex flex-col" classList={{ hidden: panel().active !== tab.id }}>
                <Show
                  when={isPreviewTab(tab) ? tab : null}
                  fallback={
                    <VisorDeArchivo
                      toolbarMount={toolbarMount}
                      project={props.project}
                      session={props.session}
                      readOnly={props.readOnly}
                      base={props.preview?.baseRef}
                      arbol={tab.tree}
                      ruta={tab.path}
                      cambiado={tab.changed}
                      enCambios={tab.changes}
                      visible={props.visible && panel().active === tab.id}
                      onSucio={(dirty) => props.files.setDirty(key(), tab.id, dirty)}
                      onGuardador={() => {}}
                      onBorrado={() => props.files.removed(key(), tab.tree, tab.path)}
                      onGuardado={props.onSaved}
                      visores={props.visores}
                    />
                  }
                >
                  {(previewTab) => (
                    <PreviewTab
                      tab={previewTab()}
                      taskKey={key()}
                      visible={props.visible && panel().active === tab.id}
                      visores={props.visores}
                      onClosed={() => props.files.updatePreview(key(), previewTab().id, { closed: true, loading: false })}
                    />
                  )}
                </Show>
              </div>
            )}</For>
            </Suspense>
          </div>
        </div>
      </Show>

        <aside class="flex min-h-0 flex-col"
          classList={{ hidden: !showTree(), "w-56 shrink-0 border-l border-border": showViewer(), "@4xl:w-64": showViewer(), "flex-1": !showViewer() }}>
          <div class="min-h-0 flex-1" classList={{ hidden: panel().side !== "files" }}>
            <Suspense fallback={null}>
            <Show when={props.preview} fallback={
            <Codigo project={props.project} session={props.session} visible={props.visible && panel().side === "files"}
              onAbrir={(tree, path, changed) => open(tree, path, false, false, changed)}
              onAbrirFijo={(tree, path, changed) => open(tree, path, false, true, changed)}
              onMovido={props.onMoved} onBorrado={props.onRemoved} onPorGuardar={setPorGuardar} />}>
              {(preview) => <VistaPreviaDeTarea project={props.project} baseRef={preview().baseRef} visible={props.visible}
                onAbrir={(tree, path) => open(tree, path, false, false, false)} />}
            </Show>
            </Suspense>
          </div>
          <Show when={panel().side === "changes"}>
            <Suspense fallback={null}>
            <ChangesList project={props.project} session={props.session} visible={props.visible}
              active={(() => { const t = activeTab(); return t && !isPreviewTab(t) ? t : undefined; })()}
              onOpen={(tree, path) => open(tree, path, true)} />
            </Suspense>
          </Show>
        </aside>
    </div>
  );
}

/** The compact list of what the task changed, one row per file; a click opens its diff. */
function ChangesList(props: {
  project: string;
  session: string;
  visible: boolean;
  active?: { tree: string; path: string; changes: boolean };
  onOpen: (tree: string, path: string) => void;
}) {
  const rows = createTaskChanges(() => props.project, () => props.session, () => props.visible);
  const files = () => rows.latest?.files ?? [];
  return (
    <div class="min-h-0 flex-1 overflow-y-auto py-1">
      <div class="px-3 pt-1 pb-2 text-caption text-neutral-500">{t("code.panel.changes.pending")}</div>
      <Show when={files().length > 0} fallback={<div class="px-3 text-xs text-neutral-500">{rows.loading ? "" : t("code.panel.changes.none")}</div>}>
        <For each={files()}>{(file) => {
          const on = () => props.active?.changes && props.active.tree === file.tree && props.active.path === file.path;
          const mark = () => file.status.charAt(0).toUpperCase();
          return (
            <Pressable onClick={() => props.onOpen(file.tree, file.path)}
              class={cn("flex w-full items-center gap-1.5 py-1 pr-3 pl-3 text-left text-label hover:bg-surface-muted", on() && "bg-surface-muted")}>
              <IconoDeArchivo ruta={file.path} class="shrink-0 text-neutral-500" />
              <span class="min-w-0 flex-1 truncate font-mono">
                <span class="font-semibold">{nameOf(file.path)}</span>
                <Show when={folderOf(file.path)}><span class="pl-1.5 text-neutral-500">{folderOf(file.path)}</span></Show>
              </span>
              <span class="shrink-0 font-mono text-caption">
                <span class="text-success-strong">+{file.added}</span>
                <Show when={file.removed > 0}><span class="text-error-strong"> −{file.removed}</span></Show>
              </span>
              <span class={cn("w-2.5 shrink-0 text-right font-mono text-2xs font-semibold", MARK[mark()] ?? "text-neutral-500")}>{mark()}</span>
            </Pressable>
          );
        }}</For>
      </Show>
      <Show when={rows.latest?.dirtyBefore}>
        {(n) => <p class="m-0 px-3 pt-3 text-caption text-neutral-500">{t("code.tree.dirty_before", { count: n() })}</p>}
      </Show>
    </div>
  );
}

