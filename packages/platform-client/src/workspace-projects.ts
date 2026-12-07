/**
 * Workspace Projects (`Proyectos`) domain client:
 * - Re-exports all pure model, parsers, serializers, merge, and filters from `./workspace-projects-model.ts`.
 * - Desk/Web edge transport wrappers over `/v1/workspaces/:id/projects` (tolerant fallback on 404/501).
 */
import { edgeFetch } from "./client.ts";
import { newIdempotencyKey } from "./idempotency.ts";
import {
  parseWorkspaceProject,
  parseWorkspaceProjects,
  workspaceProjectCreatePayload,
  workspaceProjectPath,
  workspaceProjectUpdatePayload,
  workspaceProjectsPath,
  type CreateWorkspaceProjectInput,
  type UpdateWorkspaceProjectInput,
  type WorkspaceProject,
} from "./workspace-projects-model.ts";

export * from "./workspace-projects-model.ts";

/** Reads Workspace Projects from `/v1/workspaces/:id/projects`; returns `null` on 404/501/error. */
export async function listWorkspaceProjects(accountWorkspaceId: string): Promise<WorkspaceProject[] | null> {
  const path = workspaceProjectsPath(accountWorkspaceId);
  if (!path) return null;
  try {
    const reply = await edgeFetch("GET", path);
    if (reply.status < 200 || reply.status >= 300) return null;
    return parseWorkspaceProjects(reply.body);
  } catch {
    return null;
  }
}

/** Creates a Workspace Project via `POST /v1/workspaces/:id/projects`; returns `null` on 404/501/error. */
export async function createWorkspaceProjectRemote(
  accountWorkspaceId: string,
  input: CreateWorkspaceProjectInput,
): Promise<WorkspaceProject | null> {
  const path = workspaceProjectsPath(accountWorkspaceId);
  if (!path) return null;
  try {
    const reply = await edgeFetch(
      "POST",
      path,
      workspaceProjectCreatePayload(input),
      newIdempotencyKey(),
    );
    if (reply.status < 200 || reply.status >= 300) return null;
    return parseWorkspaceProject(reply.body);
  } catch {
    return null;
  }
}

/** Updates a Workspace Project via `PATCH /v1/workspaces/:id/projects/:projectId`; returns `null` on 404/501/error. */
export async function updateWorkspaceProjectRemote(
  accountWorkspaceId: string,
  projectId: string,
  patch: UpdateWorkspaceProjectInput,
): Promise<WorkspaceProject | null> {
  const path = workspaceProjectPath(accountWorkspaceId, projectId);
  if (!path) return null;
  try {
    const reply = await edgeFetch(
      "PATCH",
      path,
      workspaceProjectUpdatePayload(patch),
      newIdempotencyKey(),
    );
    if (reply.status < 200 || reply.status >= 300) return null;
    return parseWorkspaceProject(reply.body);
  } catch {
    return null;
  }
}

/** Archives a Workspace Project via `DELETE /v1/workspaces/:id/projects/:projectId`; returns `false` on 404/501/error. */
export async function archiveWorkspaceProjectRemote(
  accountWorkspaceId: string,
  projectId: string,
): Promise<boolean> {
  const path = workspaceProjectPath(accountWorkspaceId, projectId);
  if (!path) return false;
  try {
    const reply = await edgeFetch("DELETE", path, undefined, newIdempotencyKey());
    return reply.status >= 200 && reply.status < 300;
  } catch {
    return false;
  }
}
