/** Desk: el Free router de plataforma con la sesión de Rust (`danil_edge_fetch`) y el contexto por organización. */
import { edgeFetch, edgeUntil, readDeskSessionStatus, type DeskSessionStatus, type EdgeMethod, type Patience } from "../../../../platform-client/src/client.ts";
import { me, type Me } from "../../../../platform-client/src/identity.ts";
import { workspaceCatalog, workspaces } from "../../../../platform-client/src/workspaces.ts";
import type { Workspace, WorkspaceList } from "../../../../platform-client/src/workspaces.ts";
import { freeModelScope, type FreeModelPolicy } from "../../../../session/src/free-model-policy.ts";
import { loadFreeModelPolicy } from "../../../../session/src/free-model-policy-load.ts";
import { activeWorkspaceContext } from "../../../../session/src/workspace-context.ts";
import { createFreeRouterDeskEdge, freeRouterEngine } from "./free-router-adapters.ts";
import { setFreeRouterHost, type FreeRouterHost } from "./free-router-session.ts";

const FREE_ROUTER_ACCOUNT_PATH = /^\/v1\/workspaces\/([1-9][0-9]{0,18})\/free-router(?:\/|$)/;
const PATIENCE: Patience = { retryBudgetMs: 5_000 };

type ContextCandidate = { contextId: string; org: string; sub?: string };

export type DeskFreeRouterDeps = {
  readSessionStatus?: () => Promise<DeskSessionStatus | null>;
  activeContext?: () => string | null;
  edgeFetch?: typeof edgeFetch;
  me?: (p?: Patience) => Promise<Me>;
  workspaces?: (p?: Patience) => Promise<WorkspaceList>;
  engine?: (policy: FreeModelPolicy | null) => ReturnType<typeof freeRouterEngine>;
};

function accountFromPath(path: string): string | null {
  return FREE_ROUTER_ACCOUNT_PATH.exec(path)?.[1] ?? null;
}

function orderedContexts(status: DeskSessionStatus | null, preferred: string | null): ContextCandidate[] {
  const seen = new Set<string>();
  const all: ContextCandidate[] = [];
  for (const session of status?.sessions ?? []) {
    const sub = typeof session?.sub === "string" && session.sub ? session.sub : undefined;
    for (const ctx of session?.contexts ?? []) {
      if (typeof ctx?.context_id === "string" && ctx.context_id && typeof ctx?.org === "string" && ctx.org && !seen.has(ctx.context_id)) {
        seen.add(ctx.context_id);
        all.push({ contextId: ctx.context_id, org: ctx.org, sub });
      }
    }
  }
  const priority = [preferred, status?.default_context ?? null].filter((id): id is string => typeof id === "string" && id.length > 0);
  const rank = (id: string) => {
    const idx = priority.indexOf(id);
    return idx === -1 ? priority.length : idx;
  };
  return all.sort((a, b) => rank(a.contextId) - rank(b.contextId));
}

const isWorkspaceRow = (item: unknown): item is Workspace =>
  !!item && typeof item === "object" && typeof (item as { id?: unknown }).id === "string";

export function createDeskFreeRouterHost(deps: DeskFreeRouterDeps = {}): FreeRouterHost {
  const readStatus = deps.readSessionStatus ?? readDeskSessionStatus;
  const activeContext = deps.activeContext ?? activeWorkspaceContext;
  const sendEdge = deps.edgeFetch ?? edgeFetch;
  const readMe = deps.me ?? me;
  const readWorkspaces = deps.workspaces ?? workspaces;
  const accountContexts = new Map<string, string>();

  const edge = createFreeRouterDeskEdge((path) => {
    const account = accountFromPath(path);
    return (account ? accountContexts.get(account) : undefined) ?? activeContext() ?? undefined;
  }, sendEdge);

  const readPages = async (contextId: string): Promise<Workspace[]> => {
    const items = await workspaceCatalog(
      async (ctx, method, path) => {
        const reply = await edgeUntil(method as EdgeMethod, path, undefined, PATIENCE, {
          send: <T>(m: EdgeMethod, p: string, b?: unknown, k?: string) => sendEdge<T>(m, p, b, k, ctx),
        });
        return { status: reply.status, body: reply.body };
      },
      contextId,
    );
    return items.filter(isWorkspaceRow);
  };

  const resolveSub = async (ctx: ContextCandidate, status: DeskSessionStatus | null): Promise<string | null> => {
    if (ctx.sub) return ctx.sub;
    const reply = await edgeUntil<Me>("GET", "/v1/identity/me", undefined, PATIENCE, {
      send: <T>(m: EdgeMethod, p: string, b?: unknown, k?: string) => sendEdge<T>(m, p, b, k, ctx.contextId),
    }).catch(() => null);
    if (typeof reply?.body?.id === "string" && reply.body.id) return reply.body.id;
    if ((status?.sessions?.length ?? 0) === 1 && typeof status?.account === "string" && status.account) {
      return status.account;
    }
    return null;
  };

  return {
    edge,
    identity: async (workspace) => {
      const status = await readStatus().catch(() => null);
      const candidates = orderedContexts(status, activeContext());
      if (candidates.length > 0) {
        if (!workspace) {
          const sub = await resolveSub(candidates[0], status);
          return sub ? { sub, list: { active_workspace_id: null, items: [] } } : null;
        }
        for (const ctx of candidates) {
          const rows = await readPages(ctx.contextId);
          const row = rows.find((item) => item.engine_workspace_id === workspace && item.org === ctx.org);
          if (!row) continue;
          const sub = await resolveSub(ctx, status);
          if (!sub) continue;
          accountContexts.set(row.id, ctx.contextId);
          return {
            sub,
            list: {
              active_workspace_id: row.id,
              items: [{ id: row.id, org: row.org, engine_workspace_id: row.engine_workspace_id }],
            },
          };
        }
        return null;
      }
      const [who, list] = await Promise.all([readMe(PATIENCE), readWorkspaces(PATIENCE)]);
      const items = Array.isArray(list?.items) ? list.items : [];
      if (workspace) {
        const activeRow = items.find((row) => row.id === list.active_workspace_id);
        const matched =
          items.find((row) => row.engine_workspace_id === workspace && (!activeRow?.org || row.org === activeRow.org)) ??
          items.find((row) => row.engine_workspace_id === workspace);
        if (matched?.id) return { sub: who.id, list: { ...list, active_workspace_id: matched.id } };
      }
      return { sub: who.id, list };
    },
    policy: (captured) => loadFreeModelPolicy(captured, true),
    engine: deps.engine ?? ((policy) => freeRouterEngine(policy ? freeModelScope(policy) : undefined)),
  };
}

/** Sin sesión de plataforma, o con el borde sin desplegar, la identidad es `null` y el Router queda cerrado. */
export function installDeskFreeRouter(): void {
  setFreeRouterHost(createDeskFreeRouterHost());
}
