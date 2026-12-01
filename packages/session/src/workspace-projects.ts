import type { EdgeTransport } from "../../platform-client/src/edge.ts";
import { workspacesPagePath } from "../../platform-client/src/workspaces.ts";
import type {
  CreateWorkspaceProjectRequest,
  WorkspaceProjectFolder,
  WorkspaceProjectRecord,
  WorkspaceProjectsSnapshot,
  WorkspaceProjectsSource,
} from "../../platform-client/src/workspace-projects.ts";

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

function relativeV1Path(path: string): string {
  return path.startsWith("/v1/") ? path.slice(4) : path.replace(/^\/+/, "");
}

function parseFolder(raw: unknown): WorkspaceProjectFolder | null {
  if (typeof raw === "string" && raw.trim()) return { id: raw.trim() };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === "string" ? obj.id.trim() : "";
  if (!id) return null;
  return {
    id,
    ...(typeof obj.kind === "string" && obj.kind.trim() ? { kind: obj.kind.trim() } : {}),
    ...(typeof obj.label === "string" && obj.label.trim() ? { label: obj.label.trim() } : {}),
    ...(typeof obj.remote === "string" && obj.remote.trim() ? { remote: obj.remote.trim() } : {}),
  };
}

function parseProject(raw: unknown): WorkspaceProjectRecord | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === "string" ? obj.id.trim() : "";
  const name = typeof obj.name === "string" ? obj.name.trim() : "";
  if (!id || !name) return null;
  const folders = Array.isArray(obj.folders)
    ? obj.folders.map(parseFolder).filter((f): f is WorkspaceProjectFolder => f !== null)
    : [];
  const bots = Array.isArray(obj.bots)
    ? obj.bots.filter((b): b is string => typeof b === "string" && b.trim().length > 0).map((b) => b.trim())
    : [];
  const chatSessionId = typeof obj.chat_session_id === "string" && obj.chat_session_id.trim() ? obj.chat_session_id.trim() : null;
  const version = typeof obj.version === "number" && Number.isInteger(obj.version) ? obj.version : 1;
  return {
    id,
    name,
    chatSessionId,
    folders,
    bots,
    version,
    ...(typeof obj.created_at === "string" ? { createdAt: obj.created_at } : {}),
    ...(typeof obj.updated_at === "string" ? { updatedAt: obj.updated_at } : {}),
  };
}

function parseSnapshot(body: unknown): WorkspaceProjectsSnapshot | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const obj = body as Record<string, unknown>;
  if (!Array.isArray(obj.projects)) return null;
  const projects = obj.projects.map(parseProject).filter((p): p is WorkspaceProjectRecord => p !== null);
  const taskProjects: Record<string, string> = {};
  if (obj.task_projects && typeof obj.task_projects === "object" && !Array.isArray(obj.task_projects)) {
    for (const [taskRef, projectId] of Object.entries(obj.task_projects as Record<string, unknown>)) {
      if (typeof projectId === "string" && projectId.trim()) {
        taskProjects[taskRef] = projectId.trim();
      }
    }
  }
  return { projects, taskProjects };
}

function createPayload(input: CreateWorkspaceProjectRequest) {
  return {
    name: input.name.trim(),
    folders: input.folderIds.filter((id) => id.trim()).map((id) => ({ id: id.trim() })),
    bots: input.botNames.filter((b) => b.trim()).map((b) => b.trim()),
  };
}

export function webEdgeWorkspaceProjects(
  transport: EdgeTransport,
  resolveContext: () => string | null,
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
          const response = await transport.call(relativeV1Path(workspacesPagePath(cursor)), {
            headers: { "X-Danil-Session": context },
          });
          const body = (await response.json().catch(() => null)) as { items?: unknown; next_cursor?: unknown } | null;
          if (!Array.isArray(body?.items)) return null;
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
    const ctx = context ?? resolveContext();
    if (!ctx || !workspace) return null;
    if (/^[1-9][0-9]{0,18}$/.test(workspace)) return { ctx, accountId: workspace };
    const map = await listContext(ctx);
    const accountId = map?.get(workspace);
    return accountId ? { ctx, accountId } : null;
  }

  return {
    async read(workspace, context) {
      const target = await resolveAccountId(workspace, context);
      if (!target) return null;
      try {
        const response = await transport.call(`workspaces/${target.accountId}/projects`, {
          headers: { "X-Danil-Session": target.ctx },
        });
        const body = await response.json().catch(() => null);
        return parseSnapshot(body);
      } catch {
        return null;
      }
    },
    async create(workspace, input, context) {
      const target = await resolveAccountId(workspace, context);
      if (!target) return null;
      const response = await transport.mutation(`workspaces/${target.accountId}/projects`, {
        method: "POST",
        headers: {
          "X-Danil-Session": target.ctx,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(createPayload(input)),
      });
      const body = await response.json().catch(() => null);
      return parseProject(body);
    },
    async assignTask(workspace, taskRef, projectId, context) {
      const target = await resolveAccountId(workspace, context);
      if (!target || !taskRef) return false;
      try {
        await transport.mutation(`workspaces/${target.accountId}/projects/tasks/${encodeURIComponent(taskRef)}`, {
          method: "PUT",
          headers: {
            "X-Danil-Session": target.ctx,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ project_id: projectId }),
        });
        return true;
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
        return parseSnapshot(reply.body);
      } catch {
        return null;
      }
    },
    async create(workspace, input, context) {
      const target = await resolveAccountId(workspace, context);
      if (!target) return null;
      const reply = await send(target.ctx, "POST", `/v1/workspaces/${target.accountId}/projects`, createPayload(input));
      if (reply.status !== 200 && reply.status !== 201) return null;
      return parseProject(reply.body);
    },
    async assignTask(workspace, taskRef, projectId, context) {
      const target = await resolveAccountId(workspace, context);
      if (!target || !taskRef) return false;
      try {
        const reply = await send(
          target.ctx,
          "PUT",
          `/v1/workspaces/${target.accountId}/projects/tasks/${encodeURIComponent(taskRef)}`,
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
