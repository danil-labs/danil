import { createStore, produce } from "solid-js/store";
import { searchQueryOf } from "./browserAddress.ts";
import {
  activeToolOf,
  addLauncherTab,
  closeToolTab,
  ensureToolTabs,
  rememberRecent,
  showToolTab,
  type TaskTool,
  type TaskToolState,
} from "./taskTools.ts";

export { TASK_TOOLS, activeToolOf, filesTabActive, type TaskRecent, type TaskTool, type TaskToolTab } from "./taskTools.ts";

/** A file open in a task's own files panel; `changes` opens it in the diff view. */
type TaskCodeTab = { id: string; kind?: "file"; tree: string; path: string; changes: boolean; changed: boolean; pinned: boolean };

export type TaskPreviewTab = {
  id: string;
  kind: "preview";
  tree: "";
  path: string;
  changes: false;
  changed: false;
  pinned: boolean;
  title: string;
  port: number;
  previewPath: string;
  url: string | null;
  externalUrl: string | null;
  machine: string | null;
  tunnelId: string | null;
  loading?: boolean;
  closed?: boolean;
  error?: string | null;
};

export type TaskFileTab = TaskCodeTab | TaskPreviewTab;
export const isPreviewTab = (tab: TaskFileTab | null | undefined): tab is TaskPreviewTab => Boolean(tab && tab.kind === "preview");
export const taskPreviewTabId = (port: number, previewPath = "/") => `preview:${port}:${previewPath}`;

export type TaskFilesSide = "files" | "changes";

/** An artifact or external file open in a task's side drawer. */
export type TaskArtifact = {
  project: string;
  session: string;
  rel: string;
  path: string;
  kind: "output" | "input" | "external";
  /** External file opened from a code task: shown in the loose code viewer. */
  codigo?: boolean;
};

/** Toolbar button identifier for task tools; `artifact` is the artifact drawer, which has no button. */
export type TaskSideMode = "files" | "search" | "usage" | "delegated" | "artifact";

/**
 * Right-hand docked panel beside the main chat (mutually exclusive, pushes the main chat smoothly).
 * `files` is the tabbed tool panel (Subtasks, Changes, Files, Terminal, Browser: `taskTools.ts`).
 */
export type TaskDockMode = "none" | "files" | "search" | "usage" | "artifact";

/** Legacy popover type retained as `"none"` now that all task panels dock beside the main chat. */
type TaskPopoverMode = "none";

/** Logical ownership group of a right-hand panel. */
export type TaskSidePanelKind = "files-search" | "subtasks" | "usage";

/** Presentation geometry of the docked side pane below the fixed top bar. */
export type TaskSideLayout = "closed" | "files-split" | "files-expanded" | "panel-split" | "panel-full";

export type SubtaskTarget = { project: string; session: string };

export function taskSidePanelKind(mode: TaskSideMode): TaskSidePanelKind {
  if (mode === "delegated") return "subtasks";
  if (mode === "usage") return "usage";
  return "files-search";
}

/** Whether a toolbar trigger is currently active for its corresponding docked panel. */
export function isTaskToolActive(panel: Pick<TaskFilesPanel, "dock" | "tools" | "tool">, mode: TaskSideMode): boolean {
  if (mode === "delegated") return panel.dock === "files" && activeToolOf(panel) === "subtasks";
  return panel.dock === mode;
}

/**
 * Single owner of the docked right-hand panel geometry below the fixed top bar:
 * - The tabbed tool panel and the artifact drawer dock as a card beside the chat card
 *   (`files-split`), or take the full width when expanded or on narrow windows (`files-expanded`).
 * - Search and usage are compact cards beside the chat (`panel-split`), full width when narrow.
 */
export function taskSideLayout(
  panel: Pick<TaskFilesPanel, "dock" | "expanded">,
  narrow: boolean,
): TaskSideLayout {
  if (panel.dock === "files" || panel.dock === "artifact") return narrow || panel.expanded ? "files-expanded" : "files-split";
  if (panel.dock === "search" || panel.dock === "usage") return narrow ? "panel-full" : "panel-split";
  return "closed";
}

export type TaskFilesPanel = TaskToolState & {
  /** True when a docked side pane is visible. */
  open: boolean;
  /** Mutually exclusive docked panel beside the main chat. */
  dock: TaskDockMode;
  /** Compact floating popover anchored below the fixed top-right toolbar buttons. */
  popover: TaskPopoverMode;
  expanded: boolean;
  tree: boolean;
  side: TaskFilesSide;
  mode: TaskSideMode;
  tabs: TaskFileTab[];
  active: string | null;
  dirty: string[];
  /** Subtask whose conversation the Subtasks tab shows instead of the list. */
  subtask: SubtaskTarget | null;
  /** Artifact or loose external file shown in the artifact drawer. */
  artifact: TaskArtifact | null;
};

export const taskFileTabId = (tree: string, path: string, changes: boolean) =>
  `${changes ? "cambios" : "archivo"}\u0000${tree}\u0000${path}`;

/** True when the docked right pane uses the proportional split width (the tool panel or an artifact). */
export const taskSideUsesSplitWidth = (panel: Pick<TaskFilesPanel, "dock" | "artifact">) =>
  panel.dock === "files" || (panel.dock === "artifact" && panel.artifact !== null);

const emptyPanel = (): TaskFilesPanel => ({
  open: false,
  dock: "none",
  popover: "none",
  expanded: false,
  tree: true,
  side: "files",
  mode: "files",
  tabs: [],
  active: null,
  dirty: [],
  subtask: null,
  artifact: null,
  tools: [],
  tool: null,
  recent: [],
});

function syncSummary(p: TaskFilesPanel) {
  p.popover = "none";
  p.open = p.dock !== "none";
  if (p.dock === "files") {
    ensureToolTabs(p);
    const tool = activeToolOf(p);
    if (tool === "files" || tool === "changes") p.side = tool;
    p.mode = tool === "subtasks" ? "delegated" : "files";
  } else if (p.dock === "search") p.mode = "search";
  else if (p.dock === "usage") p.mode = "usage";
  else if (p.dock === "artifact") p.mode = "artifact";
  else p.mode = "files";
  if (p.dock !== "artifact") p.artifact = null;
}

/** Per-task state of the right-side dock, in memory; only the widths persist (`lib/prefs.ts`). */
export function createTaskFiles() {
  const [panels, setPanels] = createStore<Record<string, TaskFilesPanel>>({});
  const panel = (task: string): TaskFilesPanel => panels[task] ?? emptyPanel();
  const edit = (task: string, change: (p: TaskFilesPanel) => void) =>
    setPanels(produce((all) => {
      all[task] ??= emptyPanel();
      change(all[task]);
      syncSummary(all[task]);
    }));
  const showIn = (p: TaskFilesPanel, tool: TaskTool) => {
    p.dock = "files";
    p.expanded = false;
    showToolTab(p, tool);
  };

  /**
   * The toolbar buttons. Files (the panel button) and the compact ones toggle their dock;
   * Subtasks always shows its tab, opening the panel if it was closed.
   */
  const present = (task: string, mode: TaskSideMode) => edit(task, (p) => {
    if (mode === "delegated") {
      showIn(p, "subtasks");
      p.subtask = null;
      return;
    }
    p.dock = p.dock === mode ? "none" : mode;
    p.expanded = false;
  });

  return {
    panel,
    setOpen: (task: string, open: boolean) => edit(task, (p) => {
      p.dock = open ? "files" : "none";
      if (!open) p.expanded = false;
    }),
    closeDock: (task: string) => edit(task, (p) => {
      p.dock = "none";
      p.expanded = false;
    }),
    closePopover: (task: string) => edit(task, (p) => {
      if (p.dock === "search" || p.dock === "usage") {
        p.dock = "none";
        p.expanded = false;
      }
    }),
    present,
    toggle: (task: string) => present(task, "files"),
    /** Opens the panel on a tool's tab (launcher, keyboard shortcut). */
    showTool: (task: string, tool: TaskTool) => edit(task, (p) => showIn(p, tool)),
    /** «+» in the tab row. */
    addTab: (task: string) => edit(task, (p) => {
      p.dock = "files";
      addLauncherTab(p);
    }),
    activateTool: (task: string, id: string) => edit(task, (p) => {
      if (p.tools.some((tab) => tab.id === id)) p.tool = id;
    }),
    closeTool: (task: string, id: string) => edit(task, (p) => {
      if (closeToolTab(p, id) === "subtasks") p.subtask = null;
    }),
    /** A page (or search) the panel's Browser went to, for «Recientes». */
    rememberPage: (task: string, url: string) => edit(task, (p) => rememberRecent(p, { kind: "web", url, query: searchQueryOf(url) })),
    openSubtask: (task: string, target: SubtaskTarget) => edit(task, (p) => {
      showIn(p, "subtasks");
      p.subtask = { project: target.project, session: target.session };
    }),
    showSubtaskList: (task: string) => edit(task, (p) => {
      showIn(p, "subtasks");
      p.subtask = null;
    }),
    clearSubtask: (task: string) => edit(task, (p) => {
      p.subtask = null;
    }),
    activeSubtasks: () => Object.values(panels)
      .filter((p) => p.dock === "files" && p.subtask !== null && activeToolOf(p) === "subtasks")
      .map((p) => p.subtask!.session),
    /** Every subtask a panel still holds, shown or not: its inline thread stays mounted in its tab. */
    subtaskSessions: () => Object.values(panels)
      .filter((p) => p.subtask !== null)
      .map((p) => p.subtask!.session),
    setExpanded: (task: string, expanded: boolean) => edit(task, (p) => {
      p.expanded = expanded && ((p.dock === "files" && p.tabs.length > 0) || (p.dock === "artifact" && p.artifact !== null));
    }),
    setTree: (task: string, tree: boolean) => edit(task, (p) => { p.tree = tree || p.tabs.length === 0; }),
    setSide: (task: string, side: TaskFilesSide) => edit(task, (p) => {
      p.side = side;
      p.tree = true;
      showToolTab(p, side);
    }),
    openArtifact: (task: string, artifact: TaskArtifact) => edit(task, (p) => {
      p.dock = "artifact";
      p.artifact = artifact;
    }),
    closeArtifact: (task: string) => edit(task, (p) => {
      if (p.dock !== "artifact") return;
      p.dock = "none";
      p.expanded = false;
    }),
    /** Moves the file tabs a draft looked at before its first turn onto the task that turn created. */
    attachPreview: (fromTask: string, toTask: string, tree: string) => setPanels(produce((all) => {
      const draft = all[fromTask];
      if (!draft || draft.tabs.length === 0) return;
      const target = (all[toTask] ??= emptyPanel());
      let mappedActive: string | null = null;
      for (const tab of draft.tabs) {
        if (isPreviewTab(tab)) {
          if (!target.tabs.some((other) => other.id === tab.id)) {
            target.tabs.push({ ...tab });
          }
          if (draft.active === tab.id) mappedActive = tab.id;
          continue;
        }
        const id = taskFileTabId(tree, tab.path, tab.changes);
        if (!target.tabs.some((other) => other.id === id)) {
          target.tabs.push({ ...tab, id, tree });
        }
        if (draft.active === tab.id) mappedActive = id;
      }
      if (mappedActive) target.active = mappedActive;
      if (draft.dock === "files") {
        target.dock = "files";
        target.tools = draft.tools.map((tab) => ({ ...tab }));
        target.tool = draft.tool;
        target.expanded = draft.expanded && target.tabs.length > 0;
        target.tree = draft.tree;
      }
      syncSummary(target);
      delete all[fromTask];
    })),
    open: (task: string, file: { tree: string; path: string; changes: boolean; changed?: boolean; pinned?: boolean }) => edit(task, (p) => {
      p.dock = "files";
      p.popover = "none";
      const tool = activeToolOf(p);
      if (tool !== "files" && tool !== "changes") showToolTab(p, file.changes ? "changes" : "files");
      if (!file.changes) rememberRecent(p, { kind: "file", tree: file.tree, path: file.path });
      const id = taskFileTabId(file.tree, file.path, file.changes);
      const existing = p.tabs.find((tab) => tab.id === id);
      if (existing) {
        if (file.pinned) existing.pinned = true;
        if (file.changed) existing.changed = true;
      } else {
        const tab = { id, tree: file.tree, path: file.path, changes: file.changes, changed: file.changes || Boolean(file.changed), pinned: Boolean(file.pinned) };
        const kept = p.tabs.filter((other) => other.pinned || p.dirty.includes(other.id));
        const at = p.tabs.findIndex((other) => !kept.includes(other));
        if (at < 0) kept.push(tab);
        else kept.splice(Math.min(at, kept.length), 0, tab);
        p.tabs = kept;
      }
      p.active = id;
    }),
    openPreview: (task: string, preview: Omit<TaskPreviewTab, "id" | "kind" | "tree" | "path" | "changes" | "changed" | "pinned"> & { pinned?: boolean }) => edit(task, (p) => {
      p.dock = "files";
      p.popover = "none";
      const tool = activeToolOf(p);
      if (tool !== "files" && tool !== "changes") showToolTab(p, "files");
      rememberRecent(p, { kind: "preview", port: preview.port, path: preview.previewPath, title: preview.title });
      const id = taskPreviewTabId(preview.port, preview.previewPath);
      const existing = p.tabs.find((tab): tab is TaskPreviewTab => tab.id === id && isPreviewTab(tab));
      const fields = {
        title: preview.title,
        url: preview.url,
        externalUrl: preview.externalUrl,
        machine: preview.machine,
        tunnelId: preview.tunnelId,
        loading: Boolean(preview.loading),
        closed: Boolean(preview.closed),
        error: preview.error ?? null,
      };
      if (existing) {
        Object.assign(existing, fields);
        if (preview.pinned !== undefined) existing.pinned = preview.pinned;
      } else {
        p.tabs.push({ id, kind: "preview", tree: "", path: preview.previewPath, changes: false, changed: false, pinned: preview.pinned ?? true, port: preview.port, previewPath: preview.previewPath, ...fields });
      }
      p.active = id;
    }),
    updatePreview: (
      task: string,
      id: string,
      patch: Partial<Pick<TaskPreviewTab, "title" | "url" | "externalUrl" | "machine" | "tunnelId" | "loading" | "closed" | "error">>,
    ) => edit(task, (p) => {
      const tab = p.tabs.find((other): other is TaskPreviewTab => other.id === id && isPreviewTab(other));
      if (!tab) return;
      Object.assign(tab, patch);
    }),
    pin: (task: string, id: string) => edit(task, (p) => {
      const tab = p.tabs.find((other) => other.id === id);
      if (tab) tab.pinned = true;
    }),
    activate: (task: string, id: string) => edit(task, (p) => { if (p.tabs.some((tab) => tab.id === id)) p.active = id; }),
    setDirty: (task: string, id: string, dirty: boolean) => edit(task, (p) => {
      p.dirty = p.dirty.filter((other) => other !== id);
      if (!dirty) return;
      p.dirty.push(id);
      const tab = p.tabs.find((other) => other.id === id);
      if (tab) tab.pinned = true;
    }),
    /** Closes the tabs that have no unsaved edits and returns the ones that do. */
    close: (task: string, ids: string[]): string[] => {
      const blocked = ids.filter((id) => panel(task).dirty.includes(id));
      edit(task, (p) => {
        const index = p.tabs.findIndex((tab) => tab.id === p.active);
        p.tabs = p.tabs.filter((tab) => !ids.includes(tab.id) || blocked.includes(tab.id));
        if (!p.tabs.some((tab) => tab.id === p.active)) p.active = (p.tabs[index] ?? p.tabs[index - 1] ?? p.tabs.at(-1))?.id ?? null;
        if (p.tabs.length === 0) { p.expanded = false; p.tree = true; }
      });
      return blocked;
    },
    renamed: (task: string, tree: string, from: string, to: string) => edit(task, (p) => {
      for (const tab of p.tabs) {
        if (isPreviewTab(tab) || tab.tree !== tree) continue;
        if (tab.path === from || tab.path.startsWith(`${from}/`)) {
          const previous = tab.id;
          tab.path = to + tab.path.slice(from.length);
          tab.id = taskFileTabId(tab.tree, tab.path, tab.changes);
          if (p.active === previous) p.active = tab.id;
          p.dirty = p.dirty.map((id) => (id === previous ? tab.id : id));
        }
      }
    }),
    removed: (task: string, tree: string, path: string) => edit(task, (p) => {
      const gone = p.tabs
        .filter((tab) => !isPreviewTab(tab) && tab.tree === tree && (tab.path === path || tab.path.startsWith(`${path}/`)))
        .map((tab) => tab.id);
      p.tabs = p.tabs.filter((tab) => !gone.includes(tab.id));
      p.dirty = p.dirty.filter((id) => !gone.includes(id));
      if (!p.tabs.some((tab) => tab.id === p.active)) p.active = p.tabs.at(-1)?.id ?? null;
      if (p.tabs.length === 0) { p.expanded = false; p.tree = true; }
    }),
    dirtyOf: (task: string) => panel(task).dirty,
    forget: (task: string) => setPanels(produce(all => { delete all[task]; })),
  };
}

export type TaskFiles = ReturnType<typeof createTaskFiles>;
