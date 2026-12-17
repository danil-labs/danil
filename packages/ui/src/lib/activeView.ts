import { batch, createMemo, createSignal, type Accessor } from "solid-js";
import type { DeclaredViewSpec } from "../DeclaredPluginView.tsx";
import { esProvisional } from "./taskDraft.ts";

export type PluginNavigation = {
  module?: string;
  agentId?: string | null;
  hideAgentList?: boolean;
};

/**
 * Single authoritative view rendered in the main pane, driven by left-rail
 * navigation. Replaces the retired window tab strip and split-panel grid.
 */
export type ActiveView =
  | { kind: "draft"; project: string; agent?: string | null; provisional?: string | null; workspaceProjectId?: string | null }
  | { kind: "task"; project: string; sessionId: string; workspaceProjectId?: string | null }
  | { kind: "folder"; projectId: string }
  | { kind: "bot_profile"; project: string; agent: string }
  /** Built-in core terminal screen (xterm.js over VM/local PTY). */
  | { kind: "terminal" }
  /** Built-in core live browser screen (shared CDP session + persistent profile). */
  | { kind: "browser" }
  /** A plugin screen (declared or reviewed iframe), independent of tasks, driven by its manifest. */
  | {
      kind: "plugin";
      pluginId: string;
      extensionId?: string;
      screenId?: string;
      railEntryKey?: string;
      title: string;
      url: string;
      render?: "declared" | "iframe";
      view?: DeclaredViewSpec;
      navigation?: PluginNavigation;
    };

/** Stable identity for a recently visited task kept in the lightweight LRU. */
export type RecentTaskEntry = {
  readonly id: string;
  readonly workspace: string | null;
};

export const RECENT_TASK_LIMIT = 8;

export type ActiveViewOptions = {
  recentLimit?: number;
  onEvict?: (ids: readonly string[]) => void;
  onOpenTask?: (task: { id: string; project: string; workspace: string | null }) => void;
  onMoveTask?: (id: string, project: string) => void;
  onForgetTasks?: (ids: readonly string[]) => void;
};

export function createActiveView(options: ActiveViewOptions = {}) {
  const recentLimit = Math.max(1, options.recentLimit ?? RECENT_TASK_LIMIT);
  const [view, setView] = createSignal<ActiveView>({ kind: "draft", project: "" });
  const [recentTasks, setRecentTasks] = createSignal<RecentTaskEntry[]>([]);
  const [taskProjects, setTaskProjects] = createSignal<Record<string, string>>({});
  // Tracks recency order separately from `recentTasks` so `<For each={recentTasks()}>`
  // keeps stable element references and avoids remounting side panels on task switches.
  let recencyOrder: string[] = [];

  const sessionId = (): string | null => {
    const current = view();
    return current.kind === "task" ? current.sessionId : null;
  };

  const project = (): string => {
    const current = view();
    if (current.kind === "folder") return current.projectId;
    if (current.kind === "plugin" || current.kind === "terminal" || current.kind === "browser") return "";
    return current.project;
  };

  const openFolderId = (): string | null => {
    const current = view();
    return current.kind === "folder" ? current.projectId : null;
  };

  const talkingTo = (): { project: string; name: string } | null => {
    const current = view();
    if (current.kind === "bot_profile") return { project: current.project, name: current.agent };
    if (current.kind === "draft" && current.agent) return { project: current.project, name: current.agent };
    return null;
  };

  const provisionalId = (): string | null => {
    const current = view();
    return current.kind === "draft" ? (current.provisional ?? null) : null;
  };

  const isAgentPage = (): boolean => {
    const current = view();
    return current.kind === "bot_profile" || (current.kind === "draft" && Boolean(current.agent));
  };

  const isBotProfile = (): boolean => view().kind === "bot_profile";

  const activePluginId = (): string | null => {
    const current = view();
    return current.kind === "plugin" ? current.pluginId : null;
  };

  const activePluginNavigation = (): PluginNavigation | null => {
    const current = view();
    return current.kind === "plugin" ? (current.navigation ?? null) : null;
  };

  const activePluginExtensionId = (): string | null => {
    const current = view();
    return current.kind === "plugin" ? (current.extensionId ?? null) : null;
  };

  const activePluginRailEntryKey = (): string | null => {
    const current = view();
    return current.kind === "plugin" ? (current.railEntryKey ?? null) : null;
  };

  const workspaceProjectId = (): string | null => {
    const current = view();
    return current.kind === "draft" || current.kind === "task"
      ? (current.workspaceProjectId ?? null)
      : null;
  };

  const recentTaskIds = createMemo<string[]>(
    () => {
      const ids = new Set<string>();
      const active = sessionId();
      if (active && !esProvisional(active)) ids.add(active);
      for (const entry of recentTasks()) {
        if (entry.id && !esProvisional(entry.id)) ids.add(entry.id);
      }
      return [...ids].sort();
    },
    [],
    { equals: (a, b) => a.length === b.length && a.every((id, i) => id === b[i]) },
  );

  const taskProject = (id: string): string | undefined => {
    const current = view();
    if (current.kind === "task" && current.sessionId === id) return current.project;
    return taskProjects()[id];
  };

  function touchRecent(id: string, projectId: string, workspace: string | null) {
    if (!id || esProvisional(id)) return;
    let evicted: string[] = [];
    batch(() => {
      setTaskProjects((previous) => (previous[id] === projectId ? previous : { ...previous, [id]: projectId }));
      recencyOrder = [...recencyOrder.filter((other) => other !== id), id];
      const existing = recentTasks();
      const hasEntry = existing.some((entry) => entry.id === id);
      let nextEntries = hasEntry ? existing : [...existing, { id, workspace }];
      if (recencyOrder.length > recentLimit) {
        const overflow = recencyOrder.length - recentLimit;
        evicted = recencyOrder.slice(0, overflow);
        recencyOrder = recencyOrder.slice(overflow);
        const drop = new Set(evicted);
        nextEntries = nextEntries.filter((entry) => !drop.has(entry.id));
        setTaskProjects((previous) => {
          const next = { ...previous };
          for (const removed of evicted) delete next[removed];
          return next;
        });
      }
      if (nextEntries !== existing) setRecentTasks(nextEntries);
    });
    if (evicted.length > 0) options.onEvict?.(evicted);
  }

  function openDraft(projectId: string, agent?: string | null, wpId?: string | null) {
    setView({
      kind: "draft",
      project: projectId,
      ...(agent ? { agent } : {}),
      ...(wpId ? { workspaceProjectId: wpId } : {}),
    });
  }

  function openTask(projectId: string, id: string, workspace: string | null = null, wpId?: string | null) {
    batch(() => {
      setView({
        kind: "task",
        project: projectId,
        sessionId: id,
        ...(wpId ? { workspaceProjectId: wpId } : {}),
      });
      touchRecent(id, projectId, workspace);
    });
    if (id && !esProvisional(id)) options.onOpenTask?.({ id, project: projectId, workspace });
  }

  function openFolder(projectId: string) {
    setView({ kind: "folder", projectId });
  }

  function openBotProfile(projectId: string, agent: string) {
    setView({ kind: "bot_profile", project: projectId, agent });
  }

  function openPlugin(plugin: {
    pluginId: string;
    extensionId?: string;
    screenId?: string;
    railEntryKey?: string;
    title: string;
    url: string;
    render?: "declared" | "iframe";
    view?: DeclaredViewSpec;
    navigation?: PluginNavigation;
  }) {
    setView({
      kind: "plugin",
      pluginId: plugin.pluginId,
      ...(plugin.extensionId ? { extensionId: plugin.extensionId } : {}),
      ...(plugin.screenId ? { screenId: plugin.screenId } : {}),
      ...(plugin.railEntryKey ? { railEntryKey: plugin.railEntryKey } : {}),
      title: plugin.title,
      url: plugin.url,
      ...(plugin.render ? { render: plugin.render } : {}),
      ...(plugin.view ? { view: plugin.view } : {}),
      ...(plugin.navigation ? { navigation: plugin.navigation } : {}),
    });
  }

  function updatePluginNavigation(navigation: PluginNavigation) {
    setView((current) => {
      if (current.kind !== "plugin") return current;
      return { ...current, navigation };
    });
  }

  function setProject(projectId: string) {
    setView((current) => {
      if (current.kind === "plugin") return { kind: "draft", project: projectId };
      if (current.kind === "folder") return { kind: "folder", projectId };
      if (current.kind === "task") return { ...current, project: projectId };
      if (current.kind === "bot_profile") return { ...current, project: projectId };
      return { ...current, project: projectId };
    });
  }

  function setTalkingTo(target: { project: string; name: string } | null) {
    setView((current) => {
      if (target) {
        if (current.kind === "bot_profile") return { kind: "bot_profile", project: target.project, agent: target.name };
        return { kind: "draft", project: target.project, agent: target.name };
      }
      if (current.kind === "draft" && current.agent) return { kind: "draft", project: current.project };
      if (current.kind === "bot_profile") return { kind: "draft", project: current.project };
      return current;
    });
  }

  function setProvisional(id: string | null) {
    setView((current) => {
      if (current.kind !== "draft") return current;
      if ((current.provisional ?? null) === id) return current;
      return id
        ? { ...current, provisional: id }
        : {
            kind: "draft",
            project: current.project,
            ...(current.agent ? { agent: current.agent } : {}),
            ...(current.workspaceProjectId ? { workspaceProjectId: current.workspaceProjectId } : {}),
          };
    });
  }

  function clearProvisional(id: string) {
    setView((current) => {
      if (current.kind !== "draft" || current.provisional !== id) return current;
      return {
        kind: "draft",
        project: current.project,
        ...(current.agent ? { agent: current.agent } : {}),
        ...(current.workspaceProjectId ? { workspaceProjectId: current.workspaceProjectId } : {}),
      };
    });
  }

  function moveTask(id: string, projectId: string) {
    batch(() => {
      setView((current) =>
        current.kind === "task" && current.sessionId === id && current.project !== projectId
          ? { ...current, project: projectId }
          : current,
      );
      setTaskProjects((previous) => (id in previous && previous[id] !== projectId ? { ...previous, [id]: projectId } : previous));
    });
    options.onMoveTask?.(id, projectId);
  }

  function forgetTasks(ids: readonly string[]) {
    if (ids.length === 0) return;
    const drop = new Set(ids);
    batch(() => {
      recencyOrder = recencyOrder.filter((id) => !drop.has(id));
      setRecentTasks((previous) => {
        const next = previous.filter((entry) => !drop.has(entry.id));
        return next.length === previous.length ? previous : next;
      });
      setTaskProjects((previous) => {
        let changed = false;
        const next = { ...previous };
        for (const id of ids) {
          if (id in next) {
            delete next[id];
            changed = true;
          }
        }
        return changed ? next : previous;
      });
    });
    options.onForgetTasks?.(ids);
  }

  function openTerminal() {
    setView({ kind: "terminal" });
  }

  function openBrowser() {
    setView({ kind: "browser" });
  }

  function reset(projectId = "") {
    batch(() => {
      recencyOrder = [];
      setRecentTasks([]);
      setTaskProjects({});
      setView({ kind: "draft", project: projectId });
    });
  }

  return {
    view: view as Accessor<ActiveView>,
    sessionId,
    project,
    openFolderId,
    talkingTo,
    provisionalId,
    isAgentPage,
    isBotProfile,
    activePluginId,
    activePluginNavigation,
    activePluginExtensionId,
    activePluginRailEntryKey,
    workspaceProjectId,
    recentTasks: recentTasks as Accessor<RecentTaskEntry[]>,
    recentTaskIds,
    taskProject,
    openDraft,
    openTask,
    openFolder,
    openBotProfile,
    openPlugin,
    openTerminal,
    openBrowser,
    updatePluginNavigation,
    setProject,
    setTalkingTo,
    setProvisional,
    clearProvisional,
    moveTask,
    forgetTasks,
    reset,
  };
}

export type ActiveViewStore = ReturnType<typeof createActiveView>;
