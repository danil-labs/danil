import { createEffect, createMemo, createSignal, on, onCleanup, type Accessor } from "solid-js";
import {
  archiveWorkspaceProjectRemote,
  bareTaskRef,
  createWorkspaceProjectRemote,
  listWorkspaceProjects,
  mergeWorkspaceProjects,
  updateWorkspaceProjectRemote,
  type CreateWorkspaceProjectInput,
  type UpdateWorkspaceProjectInput,
  type WorkspaceProject,
  type WorkspaceProjectsSource,
} from "../../../../platform-client/src/workspace-projects.ts";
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
  buildCreatedProject,
  buildSessionBoundProject,
  buildUpdatedProject,
  createPushRetryTracker,
  createReturnCooldownGate,
  mergeServerProjectWithLocal,
  normalizeCreateProjectInput,
  PROJECTS_RETURN_COOLDOWN_MS,
  readLocalWorkspaceProjects,
  reconcileLocalProjectsWithRemote,
  syncProjectUpdateRemote,
  toCreateProjectInput,
  writeLocalWorkspaceProjects,
} from "./workspaceProjectsSync.ts";

export {
  ensureWorkspaceProjectOnMachine,
  resolveOnlineWorkspaceProjectsMachine,
  syncWorkspaceProjectDeleteOnMachine,
  syncWorkspaceProjectUpdateOnMachine,
  type EngineCall,
  type WorkspaceProjectMachineOptions,
};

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
  /** Optional clock override for deterministic unit tests. */
  now?: () => number;
  /** Optional PRNG override for deterministic retry jitter in unit tests. */
  random?: () => number;
};

/**
 * Workspace Projects store for Desktop & Web:
 * - Syncs with `/v1/workspaces/:id/projects` via the authenticated `WorkspaceProjectsSource` (Web & Desk)
 *   or direct `edgeFetch` fallback when available.
 * - Coalesces `focus` and `visibilitychange` refreshes behind a 30 s cooldown.
 * - Prunes remotely archived synced records (`version != null`) while pushing unsynced local-only
 *   records (`version == null`) with exponential backoff and terminal 4xx stop.
 */
export function createWorkspaceProjectsStore(deps: WorkspaceProjectsStoreDeps) {
  const [localByWorkspace, setLocalByWorkspace] = createSignal<Record<string, WorkspaceProject[]>>({});
  const [remoteByWorkspace, setRemoteByWorkspace] = createSignal<Record<string, WorkspaceProject[]>>({});
  const [loadedByWorkspace, setLoadedByWorkspace] = createSignal<Record<string, boolean>>({});
  const now = deps.now ?? (() => Date.now());
  const returnGate = createReturnCooldownGate(PROJECTS_RETURN_COOLDOWN_MS, now);
  const pushRetry = createPushRetryTracker({ now, random: deps.random });
  const pushingIds = new Set<string>();
  const refreshingWorkspaces = new Set<string>();

  const updateLocal = (
    workspaceId: string,
    updater: (prev: WorkspaceProject[]) => WorkspaceProject[],
  ) => {
    setLocalByWorkspace((prev) => {
      const next = updater(prev[workspaceId] ?? readLocalWorkspaceProjects(workspaceId));
      writeLocalWorkspaceProjects(workspaceId, next);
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

  function upsertLocal(workspaceId: string, projectId: string, next: WorkspaceProject) {
    updateLocal(workspaceId, (prev) =>
      prev.some((item) => item.id === projectId)
        ? prev.map((item) => (item.id === projectId ? next : item))
        : [...prev, next],
    );
  }

  function syncRemoteUpdate(
    workspaceId: string,
    projectId: string,
    next: WorkspaceProject,
    patch: UpdateWorkspaceProjectInput,
  ) {
    if (!deps.source?.() && !deps.accountWorkspaceId()) return;
    void syncProjectUpdateRemote(projectId, next, patch, {
      readRemote: () => readRemote(workspaceId),
      createRemote: (input) => createRemote(workspaceId, input),
      patchRemote: (id, body) => patchRemote(workspaceId, id, body),
    })
      .then((server) => {
        if (server) applyRemoteRecord(workspaceId, projectId, server, next);
      })
      .catch(() => {});
  }

  function pushUnsyncedLocal(workspaceId: string, remote: readonly WorkspaceProject[]) {
    const source = deps.source?.();
    if (!source && !deps.accountWorkspaceId()) return;
    const remoteIds = new Set(remote.map((item) => item.id));
    for (const id of remoteIds) pushRetry.clear(`${workspaceId}:${id}`);
    const localItems = localByWorkspace()[workspaceId] ?? [];
    for (const item of localItems) {
      if (item.version !== undefined || remoteIds.has(item.id)) continue;
      const key = `${workspaceId}:${item.id}`;
      if (pushingIds.has(key) || !pushRetry.canAttempt(key)) continue;
      pushingIds.add(key);
      void createRemote(workspaceId, toCreateProjectInput(item))
        .then((created) => {
          if (!created) {
            pushRetry.recordFailure(key, null);
            return;
          }
          pushRetry.clear(key);
          const synced = applyRemoteRecord(workspaceId, item.id, created, item);
          if (source && item.sessionId) {
            void source.assignTask(workspaceId, bareTaskRef(item.sessionId), synced.id);
          }
        })
        .catch((error) => pushRetry.recordFailure(key, error))
        .finally(() => pushingIds.delete(key));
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
      returnGate.mark(workspaceId);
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

  const loadDeps = createMemo(
    () => [deps.workspaceId(), deps.accountWorkspaceId(), deps.source?.() ?? null, deps.readySignal?.() ?? 0] as const,
    undefined,
    { equals: (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3] },
  );

  createEffect(on(loadDeps, ([workspaceId, accountId, source], previous) => {
    if (!workspaceId) return;
    // Ya leído ese workspace con esa fuente: que lleguen los grupos de sesión (`readySignal`) o, con fuente, el id de
    // cuenta (la fuente lo resuelve sola) no cambia lo que contesta el borde; era la segunda `GET …/projects` del arranque.
    const same = previous && previous[0] === workspaceId && previous[2] === source && (source !== null || previous[1] === accountId);
    if (same && remoteByWorkspace()[workspaceId] !== undefined) return;
    const stored = readLocalWorkspaceProjects(workspaceId);
    setLocalByWorkspace((prev) => ({
      ...prev,
      [workspaceId]: prev[workspaceId]?.length ? mergeWorkspaceProjects(stored, prev[workspaceId]) : stored,
    }));
    void refresh(workspaceId);
  }));

  const activeWorkspaceId = createMemo(() => deps.workspaceId());
  createEffect(on(activeWorkspaceId, (workspaceId) => {
    if (!workspaceId || typeof window === "undefined") return;
    const onReturn = () => {
      const visible = typeof document === "undefined" || document.visibilityState === "visible";
      if (returnGate.tryEnter(workspaceId, visible)) void refresh(workspaceId);
    };
    window.addEventListener("focus", onReturn);
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", onReturn);
    onCleanup(() => {
      window.removeEventListener("focus", onReturn);
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onReturn);
    });
  }));

  const projects = createMemo<WorkspaceProject[]>(() => {
    const wid = deps.workspaceId();
    return wid ? mergeWorkspaceProjects(remoteByWorkspace()[wid], localByWorkspace()[wid]) : [];
  });

  const loading = createMemo<boolean>(() => {
    const wid = deps.workspaceId();
    return !wid || !loadedByWorkspace()[wid];
  });

  createEffect(() => {
    const wid = deps.workspaceId();
    if (!wid || !loadedByWorkspace()[wid]) return;
    writeBootProjectsCount(wid, projects().length);
  });

  const byId = (id: string | null | undefined): WorkspaceProject | null =>
    id ? projects().find((item) => item.id === id) ?? null : null;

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
    const normalized = normalizeCreateProjectInput(input);
    const remote = await createRemote(workspaceId, normalized);
    const created = buildCreatedProject(normalized, remote, now());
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
    pushRetry.clear(`${workspaceId}:${id}`);
    const updated = buildUpdatedProject(existing, patch, now());
    upsertLocal(workspaceId, id, updated);
    syncRemoteUpdate(workspaceId, id, updated, { ...patch, ifVersion: patch.ifVersion ?? existing.version });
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
    const { bare, next } = buildSessionBoundProject(existing, sessionId, sessionFolder, now());
    upsertLocal(workspaceId, projectId, next);
    const source = deps.source?.();
    if (source) void source.assignTask(workspaceId, bare, projectId);
    syncRemoteUpdate(workspaceId, projectId, next, { sessionId: bare, ifVersion: existing.version });
  }

  async function archiveProject(id: string): Promise<boolean> {
    const workspaceId = deps.workspaceId();
    if (!workspaceId || !id) return false;
    pushRetry.clear(`${workspaceId}:${id}`);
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

  return { projects, loading, byId, projectOfSession, refresh, createProject, updateProject, archiveProject, bindSession };
}

export type WorkspaceProjectsStore = ReturnType<typeof createWorkspaceProjectsStore>;
