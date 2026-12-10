import { createSignal } from "solid-js";
import type { WebSessionCommands } from "./web-session-contexts.ts";
import { fetchSessionsCatalog } from "../../platform-client/src/identity.ts";

type Row = { id: string; name: string; account: string | null };
type Reply = { status: number; body?: unknown };

export type WebRailCatalogStatus = "pending" | "ok" | "unsupported" | "error";

export type WebRailCatalogOrg = {
  context_id: string | null;
  org: string | null;
  org_name?: string | null;
  admission_required: boolean;
  plan: string | null;
  role?: string | null;
  status?: string | null;
  personal?: boolean;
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

export const DEFAULT_RAIL_RETRY_DELAYS_MS = [1_000, 2_000, 4_000] as const;

export type WebRailCatalogOptions = {
  retryDelaysMs?: readonly number[];
  signal?: AbortSignal;
  isVisible?: () => boolean;
  schedule?: (run: () => void, delayMs: number) => ReturnType<typeof setTimeout>;
  cancel?: (handle: ReturnType<typeof setTimeout>) => void;
};

/**
 * La fuente del riel web (plan web varias sesiones § 3): los workspaces del catálogo de cada
 * contexto (`GET /v1/identity/sessions/catalog`). La máquina sirve el contenido, pero nunca
 * agrega ni quita cuadros: una máquina apagada deja su cuadro en su sitio.
 * `null` para un contexto es «no se pudo comprobar»: el riel conserva lo que mostraba.
 */
export function webRailCatalog(sessions: Pick<WebSessionCommands, "handle">, options: WebRailCatalogOptions = {}) {
  const [lists, setLists] = createSignal<ReadonlyMap<string, readonly Row[] | null>>(new Map());
  const [organizations, setOrganizations] = createSignal<readonly WebRailCatalogOrg[]>([]);
  const [status, setStatus] = createSignal<WebRailCatalogStatus>("pending");
  const [settled, setSettled] = createSignal(false);
  const [retrying, setRetrying] = createSignal(false);
  const delays = options.retryDelaysMs ?? [];
  const schedule = options.schedule ?? ((run, ms) => setTimeout(run, ms));
  const cancel = options.cancel ?? ((handle) => clearTimeout(handle));
  let running: Promise<void> | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let retryIndex = 0;
  let waitingVisible = false;

  const clearRetry = () => {
    if (retryTimer !== null) {
      cancel(retryTimer);
      retryTimer = null;
    }
    waitingVisible = false;
    setRetrying(false);
  };

  if (options.signal) {
    if (options.signal.aborted) {
      clearRetry();
    } else {
      options.signal.addEventListener("abort", clearRetry, { once: true });
    }
  }

  function scheduleRecovery(): boolean {
    if (options.signal?.aborted || retryIndex >= delays.length) return false;
    if (retryTimer !== null) return true;
    const delayMs = delays[retryIndex++];
    setRetrying(true);
    retryTimer = schedule(() => {
      retryTimer = null;
      if (options.signal?.aborted) {
        setRetrying(false);
        return;
      }
      if (options.isVisible && !options.isVisible()) {
        waitingVisible = true;
        setRetrying(false);
        return;
      }
      void refresh();
    }, delayMs);
    return true;
  }

  function onFailure() {
    setStatus("error");
    if (!settled() && delays.length > 0 && !scheduleRecovery()) {
      setRetrying(false);
      setSettled(true);
    }
  }

  async function read() {
    const reply = (await fetchSessionsCatalog(sessions)) as Reply;
    if (reply.status === 404 || reply.status === 501) {
      clearRetry();
      retryIndex = 0;
      setOrganizations([]);
      setStatus("unsupported");
      setSettled(true);
      return;
    }
    if (reply.status !== 200) {
      onFailure();
      return;
    }
    const items = (reply.body as { items?: unknown } | null)?.items;
    if (!Array.isArray(items)) {
      onFailure();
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
          ...(typeof raw.org_name === "string" && raw.org_name.trim() ? { org_name: raw.org_name.trim() } : {}),
          ...(typeof raw.role === "string" && raw.role.trim() ? { role: raw.role.trim() } : {}),
          ...(typeof raw.status === "string" && raw.status.trim() ? { status: raw.status.trim() } : {}),
          ...(typeof raw.personal === "boolean" ? { personal: raw.personal } : {}),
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
    const hasUnresolvedAdmitted = nextOrgs.some(
      (org) => org.context_id !== null && org.catalog_state === "unavailable" && (next.get(org.context_id) ?? null) === null,
    );
    setLists(next);
    setOrganizations(nextOrgs);
    setStatus("ok");
    if (hasUnresolvedAdmitted && !settled() && scheduleRecovery()) {
      return;
    }
    clearRetry();
    retryIndex = 0;
    setSettled(true);
  }

  function refresh(): Promise<void> {
    if (retryTimer !== null) {
      cancel(retryTimer);
      retryTimer = null;
    }
    waitingVisible = false;
    setRetrying(false);
    if (!running) {
      running = (async () => {
        try {
          await read();
        } catch {
          onFailure();
        } finally {
          running = null;
        }
      })();
    }
    return running;
  }

  function onVisible() {
    if (!waitingVisible || options.signal?.aborted) return;
    if (options.isVisible && !options.isVisible()) return;
    waitingVisible = false;
    void refresh();
  }

  return {
    workspaces: (context: string) => lists().get(context) ?? null,
    settled,
    status,
    retrying,
    organizations,
    onVisible,
    /** El account de plataforma de un workspace del motor en ese contexto (el Free router lo necesita). */
    accountOf: (context: string, engine: string) => lists().get(context)?.find((row) => row.id === engine)?.account ?? null,
    refresh,
  };
}
