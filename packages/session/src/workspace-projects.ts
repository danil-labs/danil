import type { EdgeTransport } from "../../platform-client/src/edge.ts";
import { newIdempotencyKey } from "../../platform-client/src/idempotency.ts";
import { createDanilQueryClient, fetchKept, invalidateAfterWrite, type QueryClient, queryKeys, STALE_MS } from "../../platform-client/src/queries.ts";
import { type WorkspaceDirectory, webWorkspaceDirectory } from "./workspace-directory.ts";
import { workspacesPagePath } from "../../platform-client/src/workspaces.ts";
import {
  normalizeTaskRef,
  parseWorkspaceProject,
  parseWorkspaceProjectsSnapshot,
  workspaceProjectCreatePayload,
  workspaceProjectUpdatePayload,
  type WorkspaceProjectsSource,
} from "../../platform-client/src/workspace-projects-model.ts";

type RawWorkspaceRow = {
  id?: unknown;
  engine_workspace_id?: unknown;
};

function parseCatalogRows(items: unknown): Map<string, string> {
  const map = new Map<string, string>();
  if (!Array.isArray(items)) return map;
  for (const raw of items as RawWorkspaceRow[]) {
    if (!raw || typeof raw.id !== "string" || !raw.id) continue;
    map.set(raw.id, raw.id);
    if (typeof raw.engine_workspace_id === "string" && raw.engine_workspace_id) {
      map.set(raw.engine_workspace_id, raw.id);
    }
  }
  return map;
}


export type WebEdgeWorkspaceProjectsOptions = {
  /** El directorio compartido de la ventana (una lectura por persona); sin él, uno propio por contexto. */
  directory?: WorkspaceDirectory;
  /** La caché de la app: la lista de proyectos de un workspace vale `STALE_MS.projects` o hasta una escritura. */
  queries?: QueryClient;
  accountOf?: (context: string, workspace: string) => string | null;
  waitCatalog?: () => Promise<unknown>;
};

export function webEdgeWorkspaceProjects(
  transport: EdgeTransport,
  resolveContext: () => string | null,
  options?: WebEdgeWorkspaceProjectsOptions,
): WorkspaceProjectsSource {
  const queries = options?.queries ?? createDanilQueryClient();
  const directory = options?.directory ?? webWorkspaceDirectory(transport, queries, { personOf: () => null, activeContext: () => null });
  /** Una escritura de proyectos deja de valer la lista leída (la siguiente lectura va a la red). */
  const mutation: EdgeTransport["mutation"] = (path, init) => transport.mutation(path, init).finally(() => invalidateAfterWrite(queries, path));
  const listContext = async (context: string) => {
    const items = await directory.read(context);
    return items ? parseCatalogRows(items) : null;
  };

  async function resolveAccountId(workspace: string, context?: string): Promise<{ ctx: string; accountId: string } | null> {
    const ctx = context ?? resolveContext();
    if (!ctx || !workspace) return null;
    if (/^[1-9][0-9]{0,18}$/.test(workspace)) return { ctx, accountId: workspace };
    const known = options?.accountOf?.(ctx, workspace);
    if (known) return { ctx, accountId: known };
    if (options?.waitCatalog) {
      await options.waitCatalog().catch(() => {});
      const afterWait = options.accountOf?.(ctx, workspace);
      if (afterWait) return { ctx, accountId: afterWait };
    }
    const map = await listContext(ctx);
    const accountId = map?.get(workspace);
    return accountId ? { ctx, accountId } : null;
  }

  return {
    async read(workspace, context) {
      const target = await resolveAccountId(workspace, context);
      if (!target) return null;
      return fetchKept(queries, {
        queryKey: queryKeys.projects(target.ctx, target.accountId),
        staleTime: STALE_MS.projects,
        keep: (snapshot) => snapshot !== null,
        queryFn: async () => {
          try {
            const response = await transport.call(`workspaces/${target.accountId}/projects`, {
              headers: { "X-Danil-Session": target.ctx },
            });
            return parseWorkspaceProjectsSnapshot(await response.json().catch(() => null));
          } catch {
            return null;
          }
        },
      });
    },
    async create(workspace, input, context) {
      const target = await resolveAccountId(workspace, context);
      if (!target) return null;
      try {
        const response = await mutation(`workspaces/${target.accountId}/projects`, {
          method: "POST",
          headers: {
            "X-Danil-Session": target.ctx,
            "Content-Type": "application/json",
            "Idempotency-Key": newIdempotencyKey(),
          },
          body: JSON.stringify(workspaceProjectCreatePayload(input)),
        });
        const body = await response.json().catch(() => null);
        return parseWorkspaceProject(body);
      } catch {
        return null;
      }
    },
    async update(workspace, projectId, patch, context) {
      const target = await resolveAccountId(workspace, context);
      if (!target || !projectId.trim()) return null;
      try {
        const response = await mutation(
          `workspaces/${target.accountId}/projects/${encodeURIComponent(projectId.trim())}`,
          {
            method: "PATCH",
            headers: {
              "X-Danil-Session": target.ctx,
              "Content-Type": "application/json",
              "Idempotency-Key": newIdempotencyKey(),
            },
            body: JSON.stringify(workspaceProjectUpdatePayload(patch)),
          },
        );
        const body = await response.json().catch(() => null);
        return parseWorkspaceProject(body);
      } catch {
        return null;
      }
    },
    async archive(workspace, projectId, context) {
      const target = await resolveAccountId(workspace, context);
      if (!target || !projectId.trim()) return false;
      try {
        await mutation(
          `workspaces/${target.accountId}/projects/${encodeURIComponent(projectId.trim())}`,
          {
            method: "DELETE",
            headers: {
              "X-Danil-Session": target.ctx,
              "Idempotency-Key": newIdempotencyKey(),
            },
          },
        );
        return true;
      } catch {
        return false;
      }
    },
    async assignTask(workspace, taskRef, projectId, context) {
      const target = await resolveAccountId(workspace, context);
      const ref = normalizeTaskRef(taskRef);
      if (!target || !ref) return false;
      try {
        await mutation(`workspaces/${target.accountId}/projects/tasks/${encodeURIComponent(ref)}`, {
          method: "PUT",
          headers: {
            "X-Danil-Session": target.ctx,
            "Content-Type": "application/json",
            "Idempotency-Key": newIdempotencyKey(),
          },
          body: JSON.stringify({ project_id: projectId }),
        });
        return true;
      } catch {
        return false;
      }
    },
    forget(context) {
      directory.forget(context ?? undefined);
    },
  };
}

type DeskSend = (context: string, method: string, path: string, body?: unknown) => Promise<{ status: number; body?: unknown }>;

export function deskEdgeWorkspaceProjects(
  send: DeskSend,
  resolveContext?: () => string | null,
  resolveContexts?: () => string[],
): WorkspaceProjectsSource {
  const catalogs = new Map<string, Promise<Map<string, string> | null>>();

  function listContext(context: string): Promise<Map<string, string> | null> {
    let pending = catalogs.get(context);
    if (!pending) {
      pending = (async () => {
        const merged = new Map<string, string>();
        const seen = new Set<string>();
        let cursor: string | null = null;
        do {
          const reply = await send(context, "GET", workspacesPagePath(cursor));
          const body = reply.body as { items?: unknown; next_cursor?: unknown } | null | undefined;
          if (reply.status !== 200 || !Array.isArray(body?.items)) return null;
          for (const [k, v] of parseCatalogRows(body.items)) merged.set(k, v);
          cursor = typeof body.next_cursor === "string" && body.next_cursor ? body.next_cursor : null;
          if (cursor && seen.has(cursor)) break;
          if (cursor) seen.add(cursor);
        } while (cursor);
        return merged;
      })().catch(() => {
        catalogs.delete(context);
        return null;
      });
      catalogs.set(context, pending);
    }
    return pending;
  }

  async function resolveAccountId(workspace: string, context?: string): Promise<{ ctx: string; accountId: string } | null> {
    if (!workspace) return null;
    const candidates: string[] = [];
    const push = (c: string | null | undefined) => {
      if (c && !candidates.includes(c)) candidates.push(c);
    };
    push(context);
    push(resolveContext?.());
    for (const c of resolveContexts?.() ?? []) push(c);
    if (candidates.length === 0) return null;
    for (const ctx of candidates) {
      const map = await listContext(ctx);
      const accountId = map?.get(workspace);
      if (accountId) return { ctx, accountId };
    }
    if (/^[1-9][0-9]{0,18}$/.test(workspace)) {
      return { ctx: candidates[0], accountId: workspace };
    }
    return null;
  }

  return {
    async read(workspace, context) {
      const target = await resolveAccountId(workspace, context);
      if (!target) return null;
      try {
        const reply = await send(target.ctx, "GET", `/v1/workspaces/${target.accountId}/projects`);
        if (reply.status !== 200) return null;
        return parseWorkspaceProjectsSnapshot(reply.body);
      } catch {
        return null;
      }
    },
    async create(workspace, input, context) {
      const target = await resolveAccountId(workspace, context);
      if (!target) return null;
      try {
        const reply = await send(
          target.ctx,
          "POST",
          `/v1/workspaces/${target.accountId}/projects`,
          workspaceProjectCreatePayload(input),
        );
        if (reply.status !== 200 && reply.status !== 201) return null;
        return parseWorkspaceProject(reply.body);
      } catch {
        return null;
      }
    },
    async update(workspace, projectId, patch, context) {
      const target = await resolveAccountId(workspace, context);
      if (!target || !projectId.trim()) return null;
      try {
        const reply = await send(
          target.ctx,
          "PATCH",
          `/v1/workspaces/${target.accountId}/projects/${encodeURIComponent(projectId.trim())}`,
          workspaceProjectUpdatePayload(patch),
        );
        if (reply.status < 200 || reply.status >= 300) return null;
        return parseWorkspaceProject(reply.body);
      } catch {
        return null;
      }
    },
    async archive(workspace, projectId, context) {
      const target = await resolveAccountId(workspace, context);
      if (!target || !projectId.trim()) return false;
      try {
        const reply = await send(
          target.ctx,
          "DELETE",
          `/v1/workspaces/${target.accountId}/projects/${encodeURIComponent(projectId.trim())}`,
        );
        return reply.status >= 200 && reply.status < 300;
      } catch {
        return false;
      }
    },
    async assignTask(workspace, taskRef, projectId, context) {
      const target = await resolveAccountId(workspace, context);
      const ref = normalizeTaskRef(taskRef);
      if (!target || !ref) return false;
      try {
        const reply = await send(
          target.ctx,
          "PUT",
          `/v1/workspaces/${target.accountId}/projects/tasks/${encodeURIComponent(ref)}`,
          { project_id: projectId },
        );
        return reply.status >= 200 && reply.status < 300;
      } catch {
        return false;
      }
    },
    forget(context) {
      if (context) catalogs.delete(context);
      else catalogs.clear();
    },
  };
}
