import {
  isValidWorkspaceProjectId,
  type CreateWorkspaceProjectInput,
  type UpdateWorkspaceProjectInput,
  type WorkspaceProject,
} from "../../../../platform-client/src/workspace-projects.ts";

/** Preserves local-only UI metadata (e.g. `machineId`, `sessionFolder`) on a server-returned record. */
export function mergeServerProjectWithLocal(
  remote: WorkspaceProject,
  local?: WorkspaceProject | null,
): WorkspaceProject {
  const machineId = remote.machineId ?? local?.machineId ?? null;
  const sessionId = remote.sessionId ?? local?.sessionId ?? null;
  const sessionFolder =
    remote.sessionFolder !== undefined ? remote.sessionFolder : local?.sessionFolder;
  return {
    ...remote,
    ...(machineId ? { machineId } : {}),
    ...(sessionId ? { sessionId } : {}),
    ...(sessionFolder !== undefined ? { sessionFolder } : {}),
    taskIds: [...new Set([...remote.taskIds, ...(local?.taskIds ?? [])])],
  };
}

/**
 * Reconciles cached local projects against an authoritative remote snapshot:
 * - Drops previously synced items (`version != null`) absent from `remote` (archived on another device).
 * - Keeps unsynced local-only items (`version == null`) so they can be pushed up cleanly.
 * - Refreshes server `version` and fields on items still present remotely while retaining `machineId`.
 * - Caches remote-only projects locally so subsequent reloads render the full list immediately.
 */
export function reconcileLocalProjectsWithRemote(
  local: readonly WorkspaceProject[],
  remote: readonly WorkspaceProject[],
): WorkspaceProject[] {
  const remoteById = new Map(remote.map((item) => [item.id, item]));
  const next: WorkspaceProject[] = [];
  const seen = new Set<string>();
  for (const item of local) {
    const server = remoteById.get(item.id);
    if (!server) {
      if (item.version === undefined) {
        seen.add(item.id);
        next.push(item);
      }
      continue;
    }
    seen.add(item.id);
    const remoteAhead =
      server.version !== undefined &&
      (item.version === undefined || server.version > item.version);
    if (remoteAhead) {
      next.push(mergeServerProjectWithLocal(server, item));
    } else {
      next.push({
        ...item,
        ...(server.version !== undefined ? { version: server.version } : {}),
        ...(server.sessionId && !item.sessionId ? { sessionId: server.sessionId } : {}),
        taskIds: [...new Set([...server.taskIds, ...item.taskIds])],
      });
    }
  }
  for (const server of remote) {
    if (seen.has(server.id)) continue;
    seen.add(server.id);
    next.push(mergeServerProjectWithLocal(server, null));
  }
  return next;
}

export type RemoteProjectUpdateOps = {
  readRemote: () => Promise<WorkspaceProject[] | null>;
  createRemote: (input: CreateWorkspaceProjectInput) => Promise<WorkspaceProject | null>;
  patchRemote: (
    projectId: string,
    patch: UpdateWorkspaceProjectInput,
  ) => Promise<WorkspaceProject | null>;
};

/**
 * Syncs a Workspace Project edit/session-bind to `/v1/workspaces/:id/projects/:projectId`:
 * - Sends `if_version` on PATCH.
 * - When `version` is missing or PATCH rejects (e.g. 409 conflict), re-reads remote ONCE,
 *   retries PATCH with the fresh `version`, or creates the project remotely if absent.
 */
export async function syncProjectUpdateRemote(
  id: string,
  updated: WorkspaceProject,
  patch: UpdateWorkspaceProjectInput,
  ops: RemoteProjectUpdateOps,
): Promise<WorkspaceProject | null> {
  const initialVersion = patch.ifVersion ?? updated.version;
  if (initialVersion !== undefined) {
    const first = await ops.patchRemote(id, { ...patch, ifVersion: initialVersion });
    if (first) return first;
  }
  const snapshot = await ops.readRemote();
  if (snapshot === null) return null;
  const latest = snapshot.find((item) => item.id === id);
  if (latest && latest.version !== undefined) {
    return await ops.patchRemote(id, { ...patch, ifVersion: latest.version });
  }
  if (!latest) {
    return await ops.createRemote({
      ...(isValidWorkspaceProjectId(updated.id) ? { id: updated.id } : {}),
      name: updated.name,
      icon: updated.icon,
      color: updated.color,
      iconImage: updated.iconImage,
      folderIds: updated.folderIds,
    });
  }
  return null;
}
