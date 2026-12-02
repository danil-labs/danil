import { createEffect, createMemo, createSignal, on, type Accessor } from "solid-js";
import {
  archiveWorkspaceProjectRemote,
  bareTaskRef,
  createWorkspaceProjectRemote,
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

function newProjectId(): string {
  const suffix =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `prj_${suffix}`;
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
};

/**
 * Workspace Projects store for Desktop & Web:
 * - Syncs with `/v1/workspaces/:id/projects` via the authenticated `WorkspaceProjectsSource` (Web & Desk)
 *   or direct `edgeFetch` fallback when available.
 * - Falls back seamlessly to per-workspace `localStorage` when the edge/engine does not expose it yet,
 *   and preserves local visual customization (`icon`, `color`, `iconImage`) across reloads.
 */
export function createWorkspaceProjectsStore(deps: WorkspaceProjectsStoreDeps) {
  const [localByWorkspace, setLocalByWorkspace] = createSignal<Record<string, WorkspaceProject[]>>({});
  const [remoteByWorkspace, setRemoteByWorkspace] = createSignal<Record<string, WorkspaceProject[]>>({});
  const [loadedByWorkspace, setLoadedByWorkspace] = createSignal<Record<string, boolean>>({});

  createEffect(
    on(
      () =>
        [
          deps.workspaceId(),
          deps.accountWorkspaceId(),
          deps.source?.() ?? null,
          deps.readySignal?.() ?? 0,
        ] as const,
      ([workspaceId, accountId, source]) => {
        if (!workspaceId) return;
        const stored = readLocal(workspaceId);
        setLocalByWorkspace((prev) => ({ ...prev, [workspaceId]: stored }));
        let alive = true;
        const markLoaded = () => {
          if (!alive) return;
          setLoadedByWorkspace((prev) => (prev[workspaceId] ? prev : { ...prev, [workspaceId]: true }));
        };
        if (source) {
          void source.read(workspaceId)
            .then((snapshot) => {
              if (!alive || !snapshot) return;
              setRemoteByWorkspace((prev) => ({ ...prev, [workspaceId]: snapshot.projects }));
            })
            .catch(() => undefined)
            .finally(markLoaded);
        } else if (accountId) {
          void listWorkspaceProjects(accountId)
            .then((remote) => {
              if (!alive || !remote) return;
              setRemoteByWorkspace((prev) => ({ ...prev, [workspaceId]: remote }));
            })
            .catch(() => undefined)
            .finally(markLoaded);
        } else {
          markLoaded();
        }
        return () => {
          alive = false;
        };
      },
    ),
  );

  const projects = createMemo<WorkspaceProject[]>(() => {
    const wid = deps.workspaceId();
    if (!wid) return [];
    return mergeWorkspaceProjects(remoteByWorkspace()[wid], localByWorkspace()[wid]);
  });

  const loading = createMemo<boolean>(() => {
    const wid = deps.workspaceId();
    if (!wid) return true;
    return projects().length === 0 && !loadedByWorkspace()[wid];
  });

  createEffect(() => {
    const wid = deps.workspaceId();
    if (!wid || loading()) return;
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

  async function createProject(input: CreateWorkspaceProjectInput): Promise<WorkspaceProject> {
    const workspaceId = deps.workspaceId() ?? "default";
    const accountId = deps.accountWorkspaceId();
    const source = deps.source?.();
    const now = Date.now();
    const normalized: CreateWorkspaceProjectInput = {
      name: input.name.trim(),
      ...(input.description?.trim() ? { description: input.description.trim() } : {}),
      icon: normalizeProjectIcon(input.icon),
      color: normalizeProjectColor(input.color),
      iconImage: normalizeProjectIconImage(input.iconImage),
      folderIds: [...new Set(input.folderIds.filter(Boolean))],
    };
    const remote = source
      ? await source.create(workspaceId, normalized)
      : accountId
        ? await createWorkspaceProjectRemote(accountId, normalized)
        : null;
    const created: WorkspaceProject = remote
      ? {
          ...remote,
          icon: normalizeProjectIcon(normalized.icon ?? remote.icon),
          color: normalizeProjectColor(normalized.color ?? remote.color),
          ...(normalized.iconImage || remote.iconImage
            ? { iconImage: normalized.iconImage ?? remote.iconImage ?? null }
            : {}),
          folderIds: remote.folderIds.length ? remote.folderIds : normalized.folderIds,
          updatedAt: Math.max(now, remote.updatedAt ?? 0),
        }
      : {
          id: newProjectId(),
          name: normalized.name,
          ...(normalized.description ? { description: normalized.description } : {}),
          icon: normalizeProjectIcon(normalized.icon),
          color: normalizeProjectColor(normalized.color),
          ...(normalized.iconImage ? { iconImage: normalized.iconImage } : {}),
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
      ...(patch.name !== undefined && patch.name.trim() ? { name: patch.name.trim() } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
      ...(patch.icon !== undefined ? { icon: normalizeProjectIcon(patch.icon) } : {}),
      ...(patch.color !== undefined ? { color: normalizeProjectColor(patch.color) } : {}),
      ...(patch.iconImage !== undefined
        ? { iconImage: normalizeProjectIconImage(patch.iconImage) }
        : {}),
      ...(patch.folderIds !== undefined
        ? { folderIds: [...new Set(patch.folderIds.filter(Boolean))] }
        : {}),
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
    const source = deps.source?.();
    const accountId = deps.accountWorkspaceId();
    const sync = source?.update
      ? source.update(workspaceId, id, patch)
      : accountId
        ? updateWorkspaceProjectRemote(accountId, id, patch)
        : null;
    if (sync) {
      void sync.then((remote) => {
        if (!remote) return;
        setRemoteByWorkspace((prev) => ({
          ...prev,
          [workspaceId]: mergeWorkspaceProjects(
            [...(prev[workspaceId] ?? []).filter((item) => item.id !== id), remote],
            null,
          ),
        }));
      });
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
    const accountId = deps.accountWorkspaceId();
    if (source) {
      void source.assignTask(workspaceId, bare, projectId);
      if (source.update) {
        void source.update(workspaceId, projectId, { sessionId: bare, sessionFolder });
      }
    } else if (accountId) {
      void updateWorkspaceProjectRemote(accountId, projectId, { sessionId: bare, sessionFolder });
    }
  }

  async function archiveProject(id: string): Promise<boolean> {
    const workspaceId = deps.workspaceId();
    if (!workspaceId || !id) return false;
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
    return true;
  }

  return {
    projects,
    loading,
    byId,
    projectOfSession,
    createProject,
    updateProject,
    archiveProject,
    bindSession,
  };
}

export type WorkspaceProjectsStore = ReturnType<typeof createWorkspaceProjectsStore>;
