import { createEffect, createMemo, createSignal, on, onCleanup, type Accessor } from "solid-js";
import {
  archiveWorkspaceProjectRemote,
  bareTaskRef,
  createWorkspaceProjectRemote,
  isValidWorkspaceProjectId,
  listWorkspaceProjects,
  mergeWorkspaceProjects,
  parseWorkspaceProjects,
  updateWorkspaceProjectRemote,
  workspaceProjectsStorageKey,
  type CreateWorkspaceProjectInput,
  type UpdateWorkspaceProjectInput,
  type WorkspaceProject,
  type WorkspaceProjectsSource,
} from "../../../../platform-client/src/workspace-projects.ts";
import {
  normalizeProjectColor,
  normalizeProjectIcon,
  normalizeProjectIconImage,
} from "../../../../ui/src/projectIcons.ts";
import { writeBootProjectsCount } from "../../../../session/src/rail-boot-hints.ts";
import {
  ensureWorkspaceProjectOnMachine,
  resolveOnlineWorkspaceProjectsMachine,
  syncWorkspaceProjectDeleteOnMachine,
  syncWorkspaceProjectUpdateOnMachine,
  type EngineCall,
  type WorkspaceProjectMachineOptions,
} from "./workspaceProjectsEngine.ts";
import {
  mergeServerProjectWithLocal,
  reconcileLocalProjectsWithRemote,
  syncProjectUpdateRemote,
} from "./workspaceProjectsSync.ts";

export {
  ensureWorkspaceProjectOnMachine,
  resolveOnlineWorkspaceProjectsMachine,
  syncWorkspaceProjectDeleteOnMachine,
  syncWorkspaceProjectUpdateOnMachine,
  type EngineCall,
  type WorkspaceProjectMachineOptions,
};

function newProjectId(): string {
  const raw =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().replace(/-/g, "").slice(0, 12)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`.slice(0, 12);
  const padded = raw.length >= 8 ? raw : raw.padEnd(8, "0");
  return `prj_${padded}`;
}

function readLocal(workspaceId: string): WorkspaceProject[] {
  try {
    const raw = localStorage.getItem(workspaceProjectsStorageKey(workspaceId));
    if (!raw) return [];
    return parseWorkspaceProjects(JSON.parse(raw)) ?? [];
  } catch {
    return [];
  }
}

function writeLocal(workspaceId: string, items: WorkspaceProject[]): void {
  try {
    localStorage.setItem(workspaceProjectsStorageKey(workspaceId), JSON.stringify(items));
  } catch {
    // Storage quota or unavailable storage in sandboxed environments: keep in-memory state.
  }
}

export type WorkspaceProjectsStoreDeps = {
  /** Active engine workspace id (`workspaceActivo`). */
  workspaceId: Accessor<string | null>;
  /** Numeric account workspace id for `/v1/workspaces/:id/projects`, when connected to edge. */
  accountWorkspaceId: Accessor<string | null>;
  /** Authenticated platform projects source (`capabilities().accountProjects` on Web and Desk). */
  source?: () => WorkspaceProjectsSource | undefined;
  /** Optional reactive signal (e.g. Desk session groups count) that triggers a remote re-read when ready. */
  readySignal?: () => number;
  /** Optional target machine options for best-effort engine sync when online and advertising `workspace_projects_v1`. */
  targetMachineOptions?: (preferredMachineId?: string | null) => WorkspaceProjectMachineOptions | null;
  /** Optional engine invoker override for unit tests. */
  invokeEngine?: EngineCall;
};

/**
 * Workspace Projects store for Desktop & Web:
 * - Syncs with `/v1/workspaces/:id/projects` via the authenticated `WorkspaceProjectsSource` (Web & Desk)
 *   or direct `edgeFetch` fallback when available.
 * - Refreshes live on window focus, visibility restore, and `harness:machines` events.
 * - Prunes remotely archived synced records (`version != null`) while pushing unsynced local-only
 *   records (`version == null`) up to the server once connectivity is available.
 */
export function createWorkspaceProjectsStore(deps: WorkspaceProjectsStoreDeps) {
  const [localByWorkspace, setLocalByWorkspace] = createSignal<Record<string, WorkspaceProject[]>>({});
  const [remoteByWorkspace, setRemoteByWorkspace] = createSignal<Record<string, WorkspaceProject[]>>({});
  const [loadedByWorkspace, setLoadedByWorkspace] = createSignal<Record<string, boolean>>({});
  const pushingIds = new Set<string>();
  const refreshingWorkspaces = new Set<string>();

  const updateLocal = (
    workspaceId: string,
    updater: (prev: WorkspaceProject[]) => WorkspaceProject[],
  ) => {
    setLocalByWorkspace((prev) => {
      const next = updater(prev[workspaceId] ?? readLocal(workspaceId));
      writeLocal(workspaceId, next);
      return { ...prev, [workspaceId]: next };
    });
  };

  async function readRemote(workspaceId: string): Promise<WorkspaceProject[] | null> {
    const source = deps.source?.();
    if (source) {
      const snapshot = await source.read(workspaceId);
      return snapshot ? snapshot.projects : null;
    }
    const accountId = deps.accountWorkspaceId();
    if (accountId) return await listWorkspaceProjects(accountId);
    return null;
  }

  async function createRemote(
    workspaceId: string,
    input: CreateWorkspaceProjectInput,
  ): Promise<WorkspaceProject | null> {
    const source = deps.source?.();
    if (source) return await source.create(workspaceId, input);
    const accountId = deps.accountWorkspaceId();
    if (accountId) return await createWorkspaceProjectRemote(accountId, input);
    return null;
  }

  async function patchRemote(
    workspaceId: string,
    projectId: string,
    patch: UpdateWorkspaceProjectInput,
  ): Promise<WorkspaceProject | null> {
    const source = deps.source?.();
    if (source?.update) return await source.update(workspaceId, projectId, patch);
    const accountId = deps.accountWorkspaceId();
    if (accountId) return await updateWorkspaceProjectRemote(accountId, projectId, patch);
    return null;
  }

  function applyRemoteRecord(
    workspaceId: string,
    previousId: string,
    server: WorkspaceProject,
    localFallback?: WorkspaceProject | null,
  ) {
    const merged = mergeServerProjectWithLocal(server, localFallback);
    setRemoteByWorkspace((prev) => ({
      ...prev,
      [workspaceId]: mergeWorkspaceProjects(
        [...(prev[workspaceId] ?? []).filter((item) => item.id !== previousId && item.id !== merged.id), merged],
        null,
      ),
    }));
    updateLocal(workspaceId, (prev) => [
      ...prev.filter((item) => item.id !== previousId && item.id !== merged.id),
      merged,
    ]);
    return merged;
  }

  function pushUnsyncedLocal(workspaceId: string, remote: readonly WorkspaceProject[]) {
    const source = deps.source?.();
    const accountId = deps.accountWorkspaceId();
    if (!source && !accountId) return;
    const remoteIds = new Set(remote.map((item) => item.id));
    const localItems = localByWorkspace()[workspaceId] ?? [];
    for (const item of localItems) {
      if (item.version !== undefined || remoteIds.has(item.id)) continue;
      const key = `${workspaceId}:${item.id}`;
      if (pushingIds.has(key)) continue;
      pushingIds.add(key);
      void createRemote(workspaceId, {
        ...(isValidWorkspaceProjectId(item.id) ? { id: item.id } : {}),
        name: item.name,
        icon: item.icon,
        color: item.color,
        iconImage: item.iconImage,
        folderIds: item.folderIds,
      })
        .then((created) => {
          if (!created) return;
          const synced = applyRemoteRecord(workspaceId, item.id, created, item);
          if (source && item.sessionId) {
            void source.assignTask(workspaceId, bareTaskRef(item.sessionId), synced.id);
          }
        })
        .finally(() => {
          pushingIds.delete(key);
        });
    }
  }

  async function refresh(targetWorkspaceId?: string | null): Promise<void> {
    const workspaceId = targetWorkspaceId ?? deps.workspaceId();
    if (!workspaceId || refreshingWorkspaces.has(workspaceId)) return;
    refreshingWorkspaces.add(workspaceId);
    let shouldMarkLoaded = false;
    try {
      const hasRemote = Boolean(deps.source?.() || deps.accountWorkspaceId());
      if (!hasRemote) {
        shouldMarkLoaded = true;
        return;
      }
      const remote = await readRemote(workspaceId);
      if (deps.workspaceId() !== workspaceId) return;
      if (remote !== null) {
        shouldMarkLoaded = true;
        setRemoteByWorkspace((prev) => ({ ...prev, [workspaceId]: remote }));
        updateLocal(workspaceId, (prev) => reconcileLocalProjectsWithRemote(prev, remote));
        pushUnsyncedLocal(workspaceId, remote);
      } else {
        shouldMarkLoaded = !deps.readySignal || deps.readySignal() > 0;
      }
    } catch {
      shouldMarkLoaded = !deps.readySignal || deps.readySignal() > 0;
      // Preserve local state on transient read failures.
    } finally {
      refreshingWorkspaces.delete(workspaceId);
      if (shouldMarkLoaded && deps.workspaceId() === workspaceId) {
        setLoadedByWorkspace((prev) => (prev[workspaceId] ? prev : { ...prev, [workspaceId]: true }));
      }
    }
  }

  createEffect(
    on(
      () =>
        [
          deps.workspaceId(),
          deps.accountWorkspaceId(),
          deps.source?.() ?? null,
          deps.readySignal?.() ?? 0,
        ] as const,
      ([workspaceId]) => {
        if (!workspaceId) return;
        const stored = readLocal(workspaceId);
        setLocalByWorkspace((prev) => ({
          ...prev,
          [workspaceId]: prev[workspaceId]?.length
            ? mergeWorkspaceProjects(stored, prev[workspaceId])
            : stored,
        }));
        void refresh(workspaceId);
      },
    ),
  );

  createEffect(() => {
    const workspaceId = deps.workspaceId();
    if (!workspaceId || typeof window === "undefined") return;
    const trigger = () => {
      void refresh(workspaceId);
    };
    const onVisibility = () => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        trigger();
      }
    };
    window.addEventListener("focus", trigger);
    window.addEventListener("harness:machines", trigger);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibility);
    }
    onCleanup(() => {
      window.removeEventListener("focus", trigger);
      window.removeEventListener("harness:machines", trigger);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibility);
      }
    });
  });

  const projects = createMemo<WorkspaceProject[]>(() => {
    const wid = deps.workspaceId();
    if (!wid) return [];
    return mergeWorkspaceProjects(remoteByWorkspace()[wid], localByWorkspace()[wid]);
  });

  const loading = createMemo<boolean>(() => {
    const wid = deps.workspaceId();
    if (!wid) return true;
    return !loadedByWorkspace()[wid];
  });

  createEffect(() => {
    const wid = deps.workspaceId();
    if (!wid || !loadedByWorkspace()[wid]) return;
    writeBootProjectsCount(wid, projects().length);
  });

  const byId = (id: string | null | undefined): WorkspaceProject | null => {
    if (!id) return null;
    return projects().find((item) => item.id === id) ?? null;
  };

  const projectOfSession = (sessionId: string | null | undefined): WorkspaceProject | null => {
    if (!sessionId) return null;
    const bare = bareTaskRef(sessionId);
    return (
      projects().find(
        (item) =>
          (item.sessionId != null &&
            (item.sessionId === sessionId || bareTaskRef(item.sessionId) === bare)) ||
          item.taskIds.some((id) => id === sessionId || bareTaskRef(id) === bare),
      ) ?? null
    );
  };

  async function createProject(input: CreateWorkspaceProjectInput): Promise<WorkspaceProject> {
    const workspaceId = deps.workspaceId() ?? "default";
    const now = Date.now();
    const machineId = input.machineId?.trim() || null;
    const normalized: CreateWorkspaceProjectInput = {
      ...(isValidWorkspaceProjectId(input.id) ? { id: input.id.trim() } : {}),
      name: input.name.trim(),
      ...(input.description?.trim() ? { description: input.description.trim() } : {}),
      icon: normalizeProjectIcon(input.icon),
      color: normalizeProjectColor(input.color),
      iconImage: normalizeProjectIconImage(input.iconImage),
      folderIds: [...new Set(input.folderIds.filter(Boolean))],
      ...(machineId ? { machineId } : {}),
    };
    const remote = await createRemote(workspaceId, normalized);
    const resolvedMachineId = machineId ?? remote?.machineId ?? null;
    const created: WorkspaceProject = remote
      ? {
          ...remote,
          icon: normalizeProjectIcon(normalized.icon ?? remote.icon),
          color: normalizeProjectColor(normalized.color ?? remote.color),
          ...(normalized.iconImage || remote.iconImage
            ? { iconImage: normalized.iconImage ?? remote.iconImage ?? null }
            : {}),
          ...(resolvedMachineId ? { machineId: resolvedMachineId } : {}),
          folderIds: remote.folderIds.length ? remote.folderIds : normalized.folderIds,
          updatedAt: Math.max(now, remote.updatedAt ?? 0),
        }
      : {
          id: normalized.id ?? newProjectId(),
          name: normalized.name,
          ...(normalized.description ? { description: normalized.description } : {}),
          icon: normalizeProjectIcon(normalized.icon),
          color: normalizeProjectColor(normalized.color),
          ...(normalized.iconImage ? { iconImage: normalized.iconImage } : {}),
          ...(resolvedMachineId ? { machineId: resolvedMachineId } : {}),
          folderIds: normalized.folderIds,
          taskIds: [],
          createdAt: now,
          updatedAt: now,
        };
    if (remote) {
      setRemoteByWorkspace((prev) => ({
        ...prev,
        [workspaceId]: mergeWorkspaceProjects([...(prev[workspaceId] ?? []), created], null),
      }));
    }
    updateLocal(workspaceId, (prev) => [...prev.filter((item) => item.id !== created.id), created]);
    const machineOptions = deps.targetMachineOptions?.(created.machineId);
    if (machineOptions) {
      void ensureWorkspaceProjectOnMachine(created, machineOptions, deps.invokeEngine);
    }
    return created;
  }

  async function updateProject(
    id: string,
    patch: UpdateWorkspaceProjectInput,
  ): Promise<WorkspaceProject | null> {
    const workspaceId = deps.workspaceId();
    if (!workspaceId) return null;
    const existing = byId(id);
    if (!existing) return null;
    const now = Date.now();
    const updated: WorkspaceProject = {
      ...existing,
      ...(patch.name?.trim() ? { name: patch.name.trim() } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
      ...(patch.icon !== undefined ? { icon: normalizeProjectIcon(patch.icon) } : {}),
      ...(patch.color !== undefined ? { color: normalizeProjectColor(patch.color) } : {}),
      ...(patch.iconImage !== undefined
        ? { iconImage: normalizeProjectIconImage(patch.iconImage) }
        : {}),
      ...(patch.folderIds !== undefined
        ? { folderIds: [...new Set(patch.folderIds.filter(Boolean))] }
        : {}),
      ...(patch.machineId !== undefined ? { machineId: patch.machineId?.trim() || null } : {}),
      ...(patch.sessionId !== undefined ? { sessionId: patch.sessionId } : {}),
      ...(patch.sessionFolder !== undefined ? { sessionFolder: patch.sessionFolder } : {}),
      updatedAt: now,
    };
    if (updated.sessionId && !updated.taskIds.includes(updated.sessionId)) {
      updated.taskIds = [...updated.taskIds, updated.sessionId];
    }
    updateLocal(workspaceId, (prev) => {
      const has = prev.some((item) => item.id === id);
      return has ? prev.map((item) => (item.id === id ? updated : item)) : [...prev, updated];
    });
    if (deps.source?.() || deps.accountWorkspaceId()) {
      void syncProjectUpdateRemote(id, updated, { ...patch, ifVersion: patch.ifVersion ?? existing.version }, {
        readRemote: () => readRemote(workspaceId),
        createRemote: (input) => createRemote(workspaceId, input),
        patchRemote: (projectId, body) => patchRemote(workspaceId, projectId, body),
      }).then((server) => {
        if (server) applyRemoteRecord(workspaceId, id, server, updated);
      });
    }
    const machineOptions = deps.targetMachineOptions?.(updated.machineId);
    if (machineOptions) {
      void syncWorkspaceProjectUpdateOnMachine(updated, machineOptions, deps.invokeEngine);
    }
    return updated;
  }

  function bindSession(projectId: string, sessionId: string, sessionFolder: string): void {
    const workspaceId = deps.workspaceId();
    if (!workspaceId || !projectId || !sessionId) return;
    const existing = byId(projectId);
    if (!existing) return;
    const bare = bareTaskRef(sessionId);
    const taskIds = existing.taskIds.some((id) => id === sessionId || bareTaskRef(id) === bare)
      ? existing.taskIds
      : [...existing.taskIds, sessionId];
    const next: WorkspaceProject = {
      ...existing,
      sessionId,
      sessionFolder,
      taskIds,
      updatedAt: Date.now(),
    };
    updateLocal(workspaceId, (prev) => {
      const has = prev.some((item) => item.id === projectId);
      return has ? prev.map((item) => (item.id === projectId ? next : item)) : [...prev, next];
    });
    const source = deps.source?.();
    if (source) void source.assignTask(workspaceId, bare, projectId);
    if (source || deps.accountWorkspaceId()) {
      void syncProjectUpdateRemote(projectId, next, { sessionId: bare, ifVersion: existing.version }, {
        readRemote: () => readRemote(workspaceId),
        createRemote: (input) => createRemote(workspaceId, input),
        patchRemote: (id, body) => patchRemote(workspaceId, id, body),
      }).then((server) => {
        if (server) applyRemoteRecord(workspaceId, projectId, server, next);
      });
    }
  }

  async function archiveProject(id: string): Promise<boolean> {
    const workspaceId = deps.workspaceId();
    if (!workspaceId || !id) return false;
    const existing = byId(id);
    setRemoteByWorkspace((prev) => {
      const current = prev[workspaceId];
      if (!current) return prev;
      return { ...prev, [workspaceId]: current.filter((item) => item.id !== id) };
    });
    updateLocal(workspaceId, (prev) => prev.filter((item) => item.id !== id));
    const source = deps.source?.();
    const accountId = deps.accountWorkspaceId();
    if (source?.archive) {
      await source.archive(workspaceId, id).catch(() => false);
    } else if (accountId) {
      await archiveWorkspaceProjectRemote(accountId, id).catch(() => false);
    }
    const machineOptions = deps.targetMachineOptions?.(existing?.machineId);
    if (machineOptions) {
      void syncWorkspaceProjectDeleteOnMachine(id, machineOptions, deps.invokeEngine);
    }
    return true;
  }

  return {
    projects,
    loading,
    byId,
    projectOfSession,
    refresh,
    createProject,
    updateProject,
    archiveProject,
    bindSession,
  };
}

export type WorkspaceProjectsStore = ReturnType<typeof createWorkspaceProjectsStore>;
