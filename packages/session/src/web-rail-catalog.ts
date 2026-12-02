import { createSignal } from "solid-js";
import type { WebSessionCommands } from "./web-session-contexts.ts";
import { fetchSessionsCatalog } from "../../platform-client/src/identity.ts";

type Row = { id: string; name: string; account: string | null };
type Reply = { status: number; body?: unknown };

export type WebRailCatalogStatus = "pending" | "ok" | "unsupported" | "error";

export type WebRailCatalogOrg = {
  context_id: string | null;
  org: string | null;
  admission_required: boolean;
  plan: string | null;
  catalog_state: "listed" | "empty" | "unavailable";
  workspace_count: number;
  /**
   * Si la organización conserva el nombre provisional del checkout (Team comprada sin nombre) o ya tiene el suyo.
   * Opcional y tolerante (regla 10): mientras identity no lo publique no aparece y el alta no lo pregunta desde `/`.
   */
  name_state?: "provisional" | "set" | null;
};

export type WebRailCatalogSnapshot = {
  status: WebRailCatalogStatus;
  organizations: readonly WebRailCatalogOrg[];
};

function parseCatalogState(raw: { catalog_state?: unknown; workspaces?: unknown }): WebRailCatalogOrg["catalog_state"] {
  if (raw.catalog_state === "listed" || raw.catalog_state === "empty" || raw.catalog_state === "unavailable") {
    return raw.catalog_state;
  }
  if (Array.isArray(raw.workspaces)) {
    return raw.workspaces.length > 0 ? "listed" : "empty";
  }
  return "unavailable";
}

/**
 * La fuente del riel web (plan web varias sesiones § 3): los workspaces del catálogo de cada
 * contexto (`GET /v1/identity/sessions/catalog`). La máquina sirve el contenido, pero nunca
 * agrega ni quita cuadros: una máquina apagada deja su cuadro en su sitio.
 * `null` para un contexto es «no se pudo comprobar»: el riel conserva lo que mostraba.
 */
export function webRailCatalog(sessions: Pick<WebSessionCommands, "handle">) {
  const [lists, setLists] = createSignal<ReadonlyMap<string, readonly Row[] | null>>(new Map());
  const [organizations, setOrganizations] = createSignal<readonly WebRailCatalogOrg[]>([]);
  const [status, setStatus] = createSignal<WebRailCatalogStatus>("pending");
  const [settled, setSettled] = createSignal(false);
  let running: Promise<void> | null = null;
  async function read() {
    const reply = (await fetchSessionsCatalog(sessions)) as Reply;
    if (reply.status === 404 || reply.status === 501) {
      setOrganizations([]);
      setStatus("unsupported");
      setSettled(true);
      return;
    }
    if (reply.status !== 200) {
      setStatus("error");
      return;
    }
    const items = (reply.body as { items?: unknown } | null)?.items;
    if (!Array.isArray(items)) {
      setStatus("error");
      return;
    }
    const next = new Map<string, readonly Row[] | null>();
    const nextOrgs: WebRailCatalogOrg[] = [];
    for (const family of items) {
      for (const raw of Array.isArray(family?.contexts) ? family.contexts : []) {
        if (!raw || typeof raw !== "object") continue;
        const context = typeof raw.context_id === "string" && raw.context_id ? raw.context_id : null;
        const org = typeof raw.org === "string" && raw.org ? raw.org : null;
        const admission_required = raw.admission_required === true || !context;
        const plan = typeof raw.plan === "string" && raw.plan.trim() ? raw.plan.trim() : null;
        const workspace_count = Array.isArray(raw.workspaces) ? raw.workspaces.length : 0;
        nextOrgs.push({
          context_id: context,
          org,
          admission_required,
          plan,
          catalog_state: parseCatalogState(raw),
          workspace_count,
          // Aditivo: solo aparece cuando identity lo publica.
          ...(raw.name_state === "provisional" || raw.name_state === "set" ? { name_state: raw.name_state } : {}),
        });
        if (!context) continue;
        const rows = Array.isArray(raw.workspaces)
          ? raw.workspaces.flatMap((w: { engine_workspace_id?: unknown; account_id?: unknown; name?: unknown }) => (typeof w?.engine_workspace_id === "string" && w.engine_workspace_id ? [{ id: w.engine_workspace_id, name: typeof w.name === "string" ? w.name : w.engine_workspace_id, account: typeof w.account_id === "string" ? w.account_id : null }] : []))
          : null;
        // Un vacío confirmado es una lista vacía; uno sin comprobar conserva la lectura anterior.
        next.set(context, rows ?? (raw.catalog_state === "empty" ? [] : lists().get(context) ?? null));
      }
    }
    setLists(next);
    setOrganizations(nextOrgs);
    setStatus("ok");
    setSettled(true);
  }
  return {
    workspaces: (context: string) => lists().get(context) ?? null,
    settled,
    status,
    organizations,
    /** El account de plataforma de un workspace del motor en ese contexto (el Free router lo necesita). */
    accountOf: (context: string, engine: string) => lists().get(context)?.find((row) => row.id === engine)?.account ?? null,
    refresh: () => (running ??= read().catch(() => { setStatus("error"); }).finally(() => { running = null; })),
  };
}
