/**
 * The tool tabs of a task's right-hand panel: Subtasks, Changes, Files, Terminal and Browser.
 * Several can be open at once; a new tab starts as the launcher (`"launcher"`) and becomes the tool
 * picked from it. Pure helpers over the panel state owned by `createTaskFiles` (`taskFiles.ts`).
 */
export type TaskTool = "subtasks" | "changes" | "files" | "terminal" | "browser";

/** The tools in the order the launcher lists them. */
export const TASK_TOOLS: readonly TaskTool[] = ["subtasks", "changes", "files", "terminal", "browser"];

export type TaskToolTab = { id: string; tool: TaskTool | "launcher" };

/** Something the panel showed lately, listed under «Recientes» in the launcher. */
export type TaskRecent =
  | { kind: "file"; tree: string; path: string }
  | { kind: "preview"; port: number; path: string; title: string }
  /** A page the panel's Browser went to; `query` when it is a search. */
  | { kind: "web"; url: string; query: string | null };

export type TaskToolState = {
  /** Open tool tabs, left to right. Empty only before the panel first opens. */
  tools: TaskToolTab[];
  /** Id of the active tool tab. */
  tool: string | null;
  /** Newest first, at most `RECENT_LIMIT`. */
  recent: TaskRecent[];
};

const RECENT_LIMIT = 6;
let sequence = 0;
const newTab = (tool: TaskToolTab["tool"]): TaskToolTab => ({ id: `tool-${++sequence}`, tool });

export const activeToolOf = (state: Pick<TaskToolState, "tools" | "tool">): TaskToolTab["tool"] | null =>
  state.tools.find((tab) => tab.id === state.tool)?.tool ?? null;

/** True when the Files or the Changes tab is the one in front (the files card is what shows). */
export const filesTabActive = (state: Pick<TaskToolState, "tools" | "tool">) => {
  const tool = activeToolOf(state);
  return tool === "files" || tool === "changes";
};

/** An open panel always has a tab: the launcher when nothing else is open. */
export function ensureToolTabs(state: TaskToolState) {
  if (state.tools.length === 0) {
    const tab = newTab("launcher");
    state.tools.push(tab);
    state.tool = tab.id;
  } else if (!state.tools.some((tab) => tab.id === state.tool)) {
    state.tool = state.tools[0].id;
  }
}

/**
 * Shows a tool: its tab if already open (a launcher that asked for it goes away), the active
 * launcher turned into it, or a new tab at the end.
 */
export function showToolTab(state: TaskToolState, tool: TaskTool) {
  const current = state.tools.find((tab) => tab.id === state.tool);
  const existing = state.tools.find((tab) => tab.tool === tool);
  if (existing) {
    if (current && current !== existing && current.tool === "launcher") {
      state.tools = state.tools.filter((tab) => tab !== current);
    }
    state.tool = existing.id;
    return;
  }
  if (current?.tool === "launcher") {
    current.tool = tool;
    return;
  }
  const tab = newTab(tool);
  state.tools.push(tab);
  state.tool = tab.id;
}

/** «+»: a new launcher tab, active. */
export function addLauncherTab(state: TaskToolState) {
  const tab = newTab("launcher");
  state.tools.push(tab);
  state.tool = tab.id;
}

/** Closes a tab; the neighbour takes focus, and the last one closed leaves a launcher. */
export function closeToolTab(state: TaskToolState, id: string): TaskToolTab["tool"] | null {
  const index = state.tools.findIndex((tab) => tab.id === id);
  if (index < 0) return null;
  const [closed] = state.tools.splice(index, 1);
  if (state.tool === id) state.tool = (state.tools[index] ?? state.tools[index - 1])?.id ?? null;
  ensureToolTabs(state);
  return closed.tool;
}

const recentKey = (item: TaskRecent) =>
  item.kind === "file" ? `file\u0000${item.tree}\u0000${item.path}`
    : item.kind === "web" ? `web\u0000${item.url}` : `preview\u0000${item.port}\u0000${item.path}`;

export function rememberRecent(state: TaskToolState, item: TaskRecent) {
  const key = recentKey(item);
  state.recent = [item, ...state.recent.filter((other) => recentKey(other) !== key)].slice(0, RECENT_LIMIT);
}
