import { createSignal } from "solid-js";
import type { WebSessionCommands, WebSessionStatus } from "./web-session-contexts.ts";
import { fetchSessionsCatalog } from "../../platform-client/src/identity.ts";
import { isEmbedHost } from "../../platform-client/src/embed-auth.ts";
import { workspacesPagePath } from "../../platform-client/src/workspaces.ts";

type Row = { id: string; name: string; account: string | null };
type Reply = { status: number; body?: unknown };

async function readContextWorkspaces(
  sessions: Pick<WebSessionCommands, "handle">,
  context: string,
  org: string,
): Promise<readonly Row[] | null> {
  const rows: Row[] = [];
  const seen = new Set<string>();
  let cursor: string | null = null;
  do {
    const reply = (await sessions.handle("danil_edge_fetch", {
      method: "GET",
      path: workspacesPagePath(cursor),
      context,
    }).catch(() => null)) as Reply | null;
    if (!reply || reply.status !== 200) return null;
    const body = reply.body as { items?: unknown; next_cursor?: unknown } | null;
    if (!Array.isArray(body?.items)) return null;
    for (const raw of body.items as Array<{ id?: unknown; org?: unknown; name?: unknown; engine_workspace_id?: unknown }>) {
      if (typeof raw?.org === "string" && raw.org && raw.org !== org) continue;
      if (typeof raw?.engine_workspace_id === "string" && raw.engine_workspace_id) {
        rows.push({
          id: raw.engine_workspace_id,
          name: typeof raw.name === "string" && raw.name ? raw.name : raw.engine_workspace_id,
          account: typeof raw.id === "string" && raw.id ? raw.id : null,
        });
      }
    }
    cursor = typeof body.next_cursor === "string" && body.next_cursor ? body.next_cursor : null;
    if (cursor && seen.has(cursor)) break;
    if (cursor) seen.add(cursor);
  } while (cursor);
  return rows;
}

/**
 * La fuente del riel web (plan web varias sesiones § 3): los workspaces del catálogo de cada
 * contexto (`GET /v1/identity/sessions/catalog`). En modo embebido (`desk_bearer`), donde
 * `sessions/catalog` es exclusivo de `web_cookie`, lee `GET /v1/workspaces` por cada contexto.
 * La máquina sirve el contenido, pero nunca agrega ni quita cuadros: una máquina apagada deja
 * su cuadro en su sitio. `null` para un contexto es «no se pudo comprobar»: el riel conserva
 * lo que mostraba.
 */
export function webRailCatalog(sessions: Pick<WebSessionCommands, "handle">) {
  const [lists, setLists] = createSignal<ReadonlyMap<string, readonly Row[] | null>>(new Map());
  const [settled, setSettled] = createSignal(false);
  let running: Promise<void> | null = null;
  async function readPerContext() {
    const status = (await sessions.handle("danil_session_status").catch(() => null)) as WebSessionStatus | null;
    if (!status || status.state !== "connected") return;
    const contexts = status.sessions.flatMap((f) => f.contexts.map((c) => ({ context: c.context_id, org: c.org })));
    const entries = await Promise.all(
      contexts.map(async ({ context, org }) => [context, await readContextWorkspaces(sessions, context, org)] as const),
    );
    const next = new Map<string, readonly Row[] | null>();
    for (const [context, rows] of entries) {
      next.set(context, rows ?? lists().get(context) ?? null);
    }
    setLists(next);
    setSettled(true);
  }
  async function read() {
    if (isEmbedHost()) {
      await readPerContext();
      return;
    }
    const reply = (await fetchSessionsCatalog(sessions)) as Reply;
    if (reply.status === 404 || reply.status === 501) {
      setSettled(true);
      return;
    }
    if (reply.status === 403) {
      await readPerContext();
      return;
    }
    if (reply.status !== 200) return;
    const items = (reply.body as { items?: unknown } | null)?.items;
    const next = new Map<string, readonly Row[] | null>();
    for (const family of Array.isArray(items) ? items : []) {
      for (const raw of Array.isArray(family?.contexts) ? family.contexts : []) {
        const context = typeof raw?.context_id === "string" ? raw.context_id : null;
        if (!context) continue;
        const rows = Array.isArray(raw.workspaces)
          ? raw.workspaces.flatMap((w: { engine_workspace_id?: unknown; account_id?: unknown; name?: unknown }) => (typeof w?.engine_workspace_id === "string" && w.engine_workspace_id ? [{ id: w.engine_workspace_id, name: typeof w.name === "string" ? w.name : w.engine_workspace_id, account: typeof w.account_id === "string" ? w.account_id : null }] : []))
          : null;
        // Un vacío confirmado es una lista vacía; uno sin comprobar conserva la lectura anterior.
        next.set(context, rows ?? (raw.catalog_state === "empty" ? [] : lists().get(context) ?? null));
      }
    }
    setLists(next);
    setSettled(true);
  }
  return {
    workspaces: (context: string) => lists().get(context) ?? null,
    settled,
    /** El account de plataforma de un workspace del motor en ese contexto (el Free router lo necesita). */
    accountOf: (context: string, engine: string) => lists().get(context)?.find((row) => row.id === engine)?.account ?? null,
    refresh: () => (running ??= read().catch(() => {}).finally(() => { running = null; })),
  };
}
