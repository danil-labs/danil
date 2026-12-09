/**
 * La memoria versionada de un workspace en la cuenta de Danil (computers,
 * `/v1/workspaces/:id/memory/*`), directo al Worker: ni relay ni flota.
 *
 * - En la web, con la sesión de la persona (`capabilities().accountMemory`).
 * - En la ventana, primero con `person_session` (`danil_session_status` + `danil_edge_fetch`)
 *   para workspaces Personal · Free y multi-org; solo si no hay `person_session` conectada
 *   cae al puente legado (`danil_workspace_account` + `account_relay_token`).
 */
import {
  deleteMemoryFile,
  type MemoryFetch,
  type MemoryFileRef,
  memoryFiles,
  memoryHistory,
  type MemorySource,
  type MemoryVersion,
  readMemoryFile,
  writeMemoryFile,
} from "../../../../platform-client/src/memory.ts";
import {
  deskSessionOrgContexts,
  edgeFetch,
  readDeskSessionStatus,
  type DeskSessionStatus,
  type EdgeMethod,
  type EdgeReply,
} from "../../../../platform-client/src/client.ts";
import { activeWorkspaceContext, displayWorkspaceContext } from "../../../../session/src/workspace-context.ts";
import { entriesIn, memoryDirs, parseMemoryEntry } from "../model/memory.ts";
export { deleteMemoryFile, memoryHistory, type MemoryVersion, readMemoryFile, writeMemoryFile };
import { callEngine } from "../../../../engine-client/src/client.ts";
import type { MemoriaEntrada, MemoriaScope } from "../../../../ui/src/lib/model";
import { capabilities } from "../../../../host/src/platform.ts";

/** La memoria de un workspace en la cuenta: a dónde hablar y de qué workspace. */
export type MemoriaDeCuenta = { source: MemorySource; workspace: string };

type ClientToken = { token: string; expires_at: number; endpoint: string };
type WorkspaceAccountOf = { account?: string | null; signed_in?: boolean };
type ListedWorkspaces = { workspaces?: Array<{ id?: string; account?: { org?: string | null } | null }> };
type EdgeSend = <T = unknown>(
  method: EdgeMethod,
  path: string,
  body?: unknown,
  idempotencyKey?: string,
  context?: string,
) => Promise<EdgeReply<T>>;

export type DesktopMemoryDeps = {
  readSessionStatus?: () => Promise<DeskSessionStatus | null>;
  listWorkspaces?: () => Promise<ListedWorkspaces | null>;
  sendEdge?: EdgeSend;
  activeContext?: () => string | null;
  webMemory?: () => MemorySource | undefined;
  call?: <T>(command: string, args?: Record<string, unknown>) => Promise<T>;
};

const MARGEN_MS = 60_000;
/** Solo una base para armar rutas `/v1/...`; en Desk las llamadas pasan por `danil_edge_fetch`. */
const EDGE_ENDPOINT = "https://edge.danil.ai";

function edgeMemorySource(sendEdge: EdgeSend, context?: string): MemorySource {
  const fetch: MemoryFetch = async (input, init) => {
    const method = (init?.method ?? "GET").toUpperCase() as EdgeMethod;
    let body: unknown;
    if (init?.body !== undefined) {
      try { body = JSON.parse(init.body); }
      catch { return { status: 400, ok: false, json: async () => ({ code: "invalid_request" }) }; }
    }
    const url = new URL(input);
    const path = url.pathname + url.search;
    try {
      const reply = await sendEdge(method, path, body, undefined, context);
      const status = typeof reply?.status === "number" ? reply.status : 503;
      return { status, ok: status >= 200 && status < 300, json: async () => reply?.body ?? null };
    } catch (raw) {
      const error = raw as { status?: unknown; detail?: unknown; body?: unknown } | null;
      const status = typeof error?.status === "number" ? error.status : error?.detail === "no_session" ? 401 : 503;
      return {
        status,
        ok: false,
        json: async () => error?.body ?? (typeof error?.detail === "string" ? { error: error.detail } : null),
      };
    }
  };
  return { endpoint: EDGE_ENDPOINT, getToken: async () => "", fetch };
}

export function createMemoryAccountResolver(deps: DesktopMemoryDeps = {}) {
  const deEscritorio = new Map<string, Promise<MemoriaDeCuenta | null>>();
  const readStatus = deps.readSessionStatus ?? readDeskSessionStatus;
  const sendEdge = deps.sendEdge ?? edgeFetch;
  const engineCall = deps.call ?? callEngine;
  const listWorkspaces = deps.listWorkspaces ?? (() => engineCall<ListedWorkspaces>("list_workspaces").catch(() => null));
  const readContext = deps.activeContext ?? (() => activeWorkspaceContext() ?? displayWorkspaceContext());
  const readWeb = deps.webMemory ?? (() => capabilities().accountMemory);

  async function desdeElEscritorio(workspace: string, preferredContext: string | null): Promise<MemoriaDeCuenta | null> {
    const status = await readStatus().catch(() => null);
    if (status?.state === "connected") {
      const orgContexts = deskSessionOrgContexts(status);
      let context: string | undefined;
      if (orgContexts.size > 0) {
        const listed = await listWorkspaces().catch(() => null);
        const sealedOrg = listed?.workspaces?.find((row) => row.id === workspace)?.account?.org ?? null;
        const knownContexts = new Set(orgContexts.values());
        context =
          (sealedOrg ? orgContexts.get(sealedOrg) : undefined) ??
          (preferredContext && knownContexts.has(preferredContext) ? preferredContext : undefined) ??
          (status.default_context && knownContexts.has(status.default_context) ? status.default_context : undefined) ??
          orgContexts.values().next().value;
      } else {
        context = preferredContext ?? status.default_context ?? undefined;
      }
      return { source: edgeMemorySource(sendEdge, context), workspace };
    }

    const of = (await engineCall<WorkspaceAccountOf>("danil_workspace_account", { workspace }).catch(() => null)) ?? null;
    if (!of?.signed_in) return null;
    const account = of.account ?? null;
    let token: ClientToken | null = null;
    const pedir = async () => {
      if (token && token.expires_at - Date.now() > MARGEN_MS) return token;
      token = await engineCall<ClientToken>("account_relay_token", account ? { account } : {});
      return token;
    };
    try {
      const first = await pedir();
      return { source: { endpoint: first.endpoint, getToken: async () => (await pedir()).token }, workspace };
    } catch {
      // Un motor sin `danil_client_token`, o un plano de control sin tokens de cliente.
      return null;
    }
  }

  return function resolver(workspace: string | null | undefined): Promise<MemoriaDeCuenta | null> {
    if (!workspace) return Promise.resolve(null);
    const web = readWeb();
    if (web) return Promise.resolve({ source: web, workspace });
    const ctx = readContext();
    const key = `${workspace}\0${ctx ?? ""}`;
    let pending = deEscritorio.get(key);
    if (!pending) {
      pending = desdeElEscritorio(workspace, ctx);
      deEscritorio.set(key, pending);
      // Un fallo (sin sesión, motor viejo) se vuelve a preguntar la próxima vez.
      void pending.then((r) => r === null && deEscritorio.delete(key));
    }
    return pending;
  };
}

const resolverDeCuenta = createMemoryAccountResolver();

/** La memoria de cuenta de `workspace`, o null si este workspace no tiene cuenta de Danil aquí. */
export function memoriaDeCuenta(workspace: string | null | undefined): Promise<MemoriaDeCuenta | null> {
  return resolverDeCuenta(workspace);
}

/** Una entrada leída de la cuenta: la forma de la lista del motor, con su ruta y su versión para escribir encima. */
export type EntradaDeCuenta = MemoriaEntrada & { path: string; oid: string };

/**
 * La carpeta del repo que corresponde a ese alcance: la primera que ya tiene
 * entradas (un encargado puede ser del proyecto o del workspace), o la primera.
 */
function carpetaDe(files: MemoryFileRef[], project: string, scope: MemoriaScope): string {
  const dirs = memoryDirs(project, scope);
  return dirs.find((d) => entriesIn(files, d).length > 0) ?? (dirs[0] as string);
}

/** Lo que el motor llama `EntryView`, armado desde un archivo del repo. */
function entradaDesdeTexto(path: string, oid: string, raw: string, workspace: string, project: string): EntradaDeCuenta {
  const p = parseMemoryEntry(raw);
  const o = p.origin;
  return {
    path,
    oid,
    file: path.slice(path.lastIndexOf("/") + 1),
    type: p.type,
    modified: p.modified ?? "",
    origin: {
      workspace: o.workspace ?? workspace,
      project: o.project ?? project,
      task: o.task ?? null,
      provider: o.agent ?? null,
      handler: o.handler ?? null,
      branch: o.branch ?? null,
      commit: o.commit ?? null,
    },
    text: p.body.trim(),
    in_index: true,
  };
}

const EN_PARALELO = 6;

/** Las entradas de un alcance leídas de la cuenta, de la más nueva a la más vieja. */
export async function entradasDeCuenta(
  cuenta: MemoriaDeCuenta,
  project: string,
  scope: MemoriaScope,
): Promise<{ carpeta: string; entradas: EntradaDeCuenta[] }> {
  const listed = await memoryFiles(cuenta.source, cuenta.workspace);
  if (listed.kind !== "ok") throw listed;
  const carpeta = carpetaDe(listed.value.files, project, scope);
  const files = entriesIn(listed.value.files, carpeta);
  const out: EntradaDeCuenta[] = [];
  for (let i = 0; i < files.length; i += EN_PARALELO) {
    const lote = await Promise.all(
      files.slice(i, i + EN_PARALELO).map(async (f) => {
        const read = await readMemoryFile(cuenta.source, cuenta.workspace, f.path, listed.value.commit ?? undefined);
        return read.kind === "ok" ? entradaDesdeTexto(f.path, read.value.oid, read.value.content, cuenta.workspace, project) : null;
      }),
    );
    for (const e of lote) if (e) out.push(e);
  }
  out.sort((a, b) => b.modified.localeCompare(a.modified));
  return { carpeta, entradas: out };
}
