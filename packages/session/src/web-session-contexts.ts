/**
 * La web con los mismos tres comandos de sesión que Desk (`danil_session_status`,
 * `danil_edge_fetch`, `danil_sign_out`), sobre la cookie del borde en vez del motor.
 * Así el riel, el «+» y la ventana montan `createSessionContexts` igual que Desk.
 *
 * - El conjunto de la cookie trae una sesión por correo y un contexto por organización
 *   (`GET /v1/identity/sessions`). Cada llamada lleva su `X-Danil-Session` y solo vale con
 *   el eco del mismo contexto y la misma organización.
 * - Ninguna llamada de la ventana cae en el contexto por omisión: sin contexto solo pasan
 *   las rutas de la sesión misma.
 * - Un 401 de un contexto se queda en ese contexto (W4). Solo la lectura del conjunto sin
 *   cookie viva cierra la página.
 * - Una lectura por recurso y carga: el conjunto y el catálogo viven en la caché de la app (`STALE_MS.sessions`) y
 *   los olvida una escritura de identity o workspaces (`mutatesSessionReads`) o de la sesión misma. `me` es de la persona, no
 *   del contexto: una consulta por `sub` en la caché de la app (`queryKeys.me`), que contesta esa persona aunque el
 *   navegador tenga varias cuentas (`edgePerson`); las tres organizaciones de la misma persona leen una vez. Toda escritura invalida su dominio
 *   (`invalidateAfterWrite`); el transporte de la ventana usa la misma regla.
 */
import { hasSessionCopies } from "./session-storage.ts";
import { currentEdgeSession } from "../../platform-client/src/client.ts";
import { EdgeError, type EdgeTransport } from "../../platform-client/src/edge.ts";
import { SESSION_ROUTES, SHARED_SESSION_READS } from "../../platform-client/src/identity.ts";
import { createDanilQueryClient, fetchKept, fetchReply, invalidateAfterWrite, isCancelledError, keptQueryFn, type QueryClient, queryKeys, STALE_MS } from "../../platform-client/src/queries.ts";
import { uploadWorkspaceOf } from "../../platform-client/src/upload-workspace.ts";

type Args = Record<string, unknown>;
type Context = { context_id: string; org: string; org_name: string | null; plan: string | null; role?: string | null; personal?: boolean; status?: string | null; suspension_reason?: string | null };
type Family = { family: string; sub: string; email: string | null; contexts: Context[] };
/** `primary`: la persona que contesta el borde sin contexto. `active_context`: la última organización activa guardada en identity (`default_context` del conjunto), si está en él. */
export type WebSessionStatus = { state: "connected" | "disconnected"; sessions: Family[]; default_context?: string | null; active_context?: string | null; primary?: string | null };

const PERSON_PATH = "/v1/identity/me";
const SESSIONS_KEY = ["identity", "sessions", "set"] as const;
const CATALOG_KEY = ["identity", "sessions", "shared"] as const;
/** La llave de `catalogReads` del catálogo del riel (`GET /v1/identity/sessions/catalog`, sin contexto). */
const RAIL_CATALOG = JSON.stringify({ method: "GET", path: "/v1/identity/sessions/catalog" });
const COMMANDS = new Set(["danil_session_status", "danil_edge_fetch", "danil_sign_out"]);
const OPAQUE = /^[A-Za-z0-9_-]{1,128}$/;
const PATH = /^\/v1\/[A-Za-z0-9_\-./]+(\?[A-Za-z0-9_\-.=&%]*)?$/;
const METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);
const text = (value: unknown) => (typeof value === "string" && value ? value : null);
const shared = (args: Args) => String(args.method ?? "GET").toUpperCase() === "GET" && typeof args.path === "string" && SHARED_SESSION_READS.has(args.path);
const refused = (detail: string, extra: Args = {}) => ({ detail, ...extra });
/** Una escritura que puede cambiar el conjunto, el catálogo o `me`: las rutas de identity y workspaces (con o sin `/v1`). */
export const mutatesSessionReads = (path: string) => /^\/?(?:v1\/)?(identity|workspaces)(\/|\?|$)/.test(path);

/** Un catálogo 200 con algún contexto admitido en `unavailable` no se guarda en caché para permitir reintento rápido. */
export function hasUnavailableAdmittedCatalog(body: unknown): boolean {
  const items = body && typeof body === "object" ? (body as { items?: unknown }).items : null;
  if (!Array.isArray(items)) return false;
  for (const family of items) {
    const contexts = family && typeof family === "object" ? (family as { contexts?: unknown }).contexts : null;
    if (!Array.isArray(contexts)) continue;
    for (const raw of contexts) {
      if (!raw || typeof raw !== "object") continue;
      const entry = raw as { context_id?: unknown; catalog_state?: unknown };
      if (typeof entry.context_id === "string" && entry.context_id && entry.catalog_state === "unavailable") {
        return true;
      }
    }
  }
  return false;
}

function parseStatus(body: unknown): WebSessionStatus {
  const raw = (body && typeof body === "object" ? body : {}) as { items?: unknown; default_context?: unknown; primary?: unknown };
  const items = Array.isArray(raw.items) ? raw.items : [];
  const sessions = items.flatMap((item): Family[] => {
    const f = (item ?? {}) as { session_id?: unknown; sub?: unknown; email?: unknown; contexts?: unknown };
    const family = text(f.session_id), sub = text(f.sub);
    if (!family || !OPAQUE.test(family) || !sub) return [];
    const contexts = (Array.isArray(f.contexts) ? f.contexts : []).flatMap((entry): Context[] => {
      const c = (entry ?? {}) as Record<string, unknown>;
      const id = text(c.context_id), org = text(c.org);
      if (!id || !OPAQUE.test(id) || !org) return [];
      return [{ context_id: id, org, org_name: text(c.org_name), plan: text(c.plan), ...(text(c.role) ? { role: text(c.role) } : {}), ...(typeof c.personal === "boolean" ? { personal: c.personal } : {}), ...(text(c.status) ? { status: text(c.status) } : {}), ...(text(c.suspension_reason) ? { suspension_reason: text(c.suspension_reason) } : {}) }];
    });
    return [{ family, sub, email: text(f.email), contexts }];
  });
  // La organización activa es la última que quedó activa, guardada en el servidor: el contexto por omisión del
  // conjunto (identity `web_sessions.default_context`, que fija `POST /v1/identity/organizations/select`). Sin él (o
  // si ya no está en el conjunto), la personal del primer correo.
  const server = text(raw.default_context);
  const listed = server && sessions.some((f) => f.contexts.some((c) => c.context_id === server)) ? server : null;
  const first = sessions[0]?.contexts;
  // `null` es que ya no hay principal (se cerró o venció): sin contexto no contesta nadie y todas van con el suyo.
  const primary = raw.primary === undefined ? sessions[0]?.sub ?? null : sessions.find((f) => f.family === raw.primary)?.sub ?? null;
  return { state: "connected", sessions, primary, active_context: listed, default_context: listed ?? (first?.find((c) => c.personal) ?? first?.[0])?.context_id ?? null };
}

export function sessionSetSignature(status: WebSessionStatus): string {
  const entries = status.sessions
    // `plan` y `role` incluidos: un upgrade o cambio de rol invalida las lecturas al momento (P2-4).
    .flatMap((f) => f.contexts.map((c) => JSON.stringify([c.context_id, c.org, c.status ?? "", c.suspension_reason ?? "", c.plan ?? "", c.role ?? ""])))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return JSON.stringify([status.state, entries]);
}

/** Lo que se espera para confirmar un 401 si cerrar borraría algo: un tropiezo del borde no saca a nadie. */
const CONFIRM_MS = 2_000;

export function webSessionCommands(transport: EdgeTransport, options: { expired: () => void; changed?: (status: WebSessionStatus) => void; queries?: QueryClient; confirmMs?: number }) {
  const queries = options.queries ?? createDanilQueryClient();
  let last: WebSessionStatus | null = null;
  let lastSessionSig: string | null = null;
  let sessionSigEpoch = 0;
  const known = new Map<string, { org: string; sub: string; family: string }>();

  // Un conjunto con las mismas sesiones conserva las lecturas cacheadas; un cambio real sí las invalida.
  const readSet = async () => {
    const epoch = sessionSigEpoch;
    const body = await (await transport.call("identity/sessions")).json() as { items?: unknown } | null;
    // identity cerró todas las sesiones y el conjunto sigue: es «sin sesión», no una respuesta a medias.
    if (Array.isArray(body?.items) && !body.items.length) throw new EdgeError(401, null, "session_not_in_set");
    const read = parseStatus(body);
    if (epoch === sessionSigEpoch) {
      const sig = sessionSetSignature(read);
      if (lastSessionSig !== null && sig !== lastSessionSig) reads.invalidate();
      lastSessionSig = sig;
    }
    return read;
  };
  /** El conjunto (`GET /v1/identity/sessions`) en la caché de la app: vale `STALE_MS.sessions` o hasta una escritura. */
  const setQuery = { queryKey: SESSIONS_KEY, queryFn: readSet, staleTime: STALE_MS.sessions };
  const sessionSet = {
    /** `fresh`: quien sabe que el conjunto pudo cambiar (un `refresh(true)`) pide otra lectura; comparte la que va en curso. */
    read: (fresh = false) => queries.fetchQuery(fresh ? { ...setQuery, staleTime: 0 } : setQuery),
    /** Lo leído deja de valer y una lectura en curso (de antes del cambio) se cancela: quien la esperaba relee. */
    invalidate: () => {
      void queries.cancelQueries({ queryKey: SESSIONS_KEY, exact: true }, { revert: false });
      void queries.invalidateQueries({ queryKey: SESSIONS_KEY, exact: true, refetchType: "none" });
    },
  };
  /** El catálogo y lo demás compartido sin contexto, por la petición misma (ruta y contexto); solo se guarda un 2xx completo. */
  const keepCatalogReply = (key: string, reply: { status: number; body?: unknown }) =>
    reply.status >= 200 && reply.status < 300 && !(key === RAIL_CATALOG && hasUnavailableAdmittedCatalog(reply.body));
  const catalogQuery = (key: string) => ({ queryKey: [...CATALOG_KEY, key], staleTime: STALE_MS.sessions, queryFn: keptQueryFn(() => edgeRequest(JSON.parse(key) as Args), (reply) => keepCatalogReply(key, reply)) });
  const catalogReads = {
    read: (key: string) => fetchKept(queries, { ...catalogQuery(key), queryFn: () => edgeRequest(JSON.parse(key) as Args), keep: (reply) => keepCatalogReply(key, reply) }),
    invalidate: () => void queries.invalidateQueries({ queryKey: CATALOG_KEY, refetchType: "none" }),
  };
  /**
   * `me` de la persona del contexto (`sub`): una lectura para todos sus contextos. Se conserva
   * `STALE_MS.person` o hasta que algo la cambie: una escritura de identity, un cambio real del conjunto, un 401 o cerrar sesión (`invalidate`).
   */
  const readPerson = (context: unknown) => {
    // Sin contexto se pregunta por quien está en pantalla y, si no hay nadie todavía, por la cuenta principal.
    const sub = known.get(text(context) ?? currentEdgeSession() ?? "")?.sub ?? last?.primary ?? last?.sessions[0]?.sub ?? "-";
    return fetchReply(queries, { queryKey: queryKeys.me(sub), staleTime: STALE_MS.person, queryFn: () => edgePerson(sub, text(context)) });
  };
  /**
   * La cuenta principal va sin `X-Danil-Session`: es quien contesta el borde sin él, identity le renueva su organización
   * por omisión y ninguna lectura de `me` lleva el contexto de una que no es la activa (ADR 2026-12-06). Otra persona
   * va con un contexto suyo: el que se está viendo, el de quien pregunta o cualquiera de los demás. Una organización
   * vencida no habla por las otras: solo se rechaza cuando ninguna de la persona contesta.
   */
  async function edgePerson(sub: string, own: string | null) {
    const bare = () => edgeRequest({ method: "GET", path: PERSON_PATH });
    if (sub === "-" || sub === last?.primary) return bare();
    const mine = [...known].filter(([, v]) => v.sub === sub).map(([id]) => id);
    const tries = [...new Set([currentEdgeSession(), own, ...mine])].filter((id): id is string => !!id && mine.includes(id));
    if (!tries.length) throw refused("session_not_in_set");
    let refusal: unknown;
    let reply: Awaited<ReturnType<typeof edgeRequest>> | null = null;
    for (const id of tries) {
      try {
        const next = await edgeRequest({ method: "GET", path: PERSON_PATH, context: id });
        if (next.status === 200) return next;
        reply ??= next;
      } catch (error) {
        if ((error as { status?: unknown } | null)?.status !== 401) throw error;
        refusal ??= error;
      }
    }
    // Un fallo pasajero de una organización viva pesa más que el rechazo de una vencida.
    if (reply) return reply;
    throw refusal;
  }
  const reads = { invalidate: () => { catalogReads.invalidate(); void queries.invalidateQueries({ queryKey: ["identity", "me"], refetchType: "none" }); } };
  const readShared = (key: string, path: unknown, context: unknown) => (path === PERSON_PATH ? readPerson(context) : catalogReads.read(key));
  const invalidate = () => { sessionSigEpoch += 1; lastSessionSig = null; sessionSet.invalidate(); reads.invalidate(); };

  const readSessions = (fresh: boolean) => sessionSet.read(fresh).catch((error: unknown) => {
    if (isCancelledError(error)) return sessionSet.read(fresh);
    throw error;
  });
  const ended = (error: unknown) => error instanceof EdgeError && error.status === 401;
  let confirming: Promise<WebSessionStatus> | null = null;
  /** Tras un 401, la segunda lectura decide: otro 401 es sesión terminada; cualquier otra respuesta, no. */
  const confirmed = () => (confirming ??= (async () => {
    if (last?.state === "connected" || hasSessionCopies()) await new Promise((resolve) => setTimeout(resolve, options.confirmMs ?? CONFIRM_MS));
    return readSessions(true);
  })().finally(() => { confirming = null; }));

  async function status(fresh = false): Promise<WebSessionStatus> {
    try {
      last = await readSessions(fresh).catch((error: unknown) => {
        if (ended(error)) return confirmed();
        throw error;
      });
    } catch (error) {
      if (ended(error)) {
        sessionSigEpoch += 1;
        lastSessionSig = null;
        reads.invalidate();
        last = { state: "disconnected", sessions: [] };
        known.clear();
        options.expired();
        return last;
      }
      throw refused("unavailable");
    }
    known.clear();
    for (const f of last.sessions) for (const c of f.contexts) known.set(c.context_id, { org: c.org, sub: f.sub, family: f.family });
    options.changed?.(last);
    return last;
  }

  async function edgeRequest(args: Args) {
    const method = String(args.method ?? "GET").toUpperCase();
    const path = text(args.path);
    const context = text(args.context);
    if (!METHODS.has(method) || !path || !PATH.test(path) || path.includes("..")) throw refused("invalid_request");
    if (!context && !SESSION_ROUTES.has(path.split("?")[0]) && !(method === "GET" && path === PERSON_PATH)) throw refused("session_selection_required");
    const scope = context ? known.get(context) : undefined;
    if (context && !scope) throw refused("session_not_in_set");
    const headers = new Headers({ ...(context ? { "X-Danil-Session": context } : {}) });
    // Las subidas de archivos de tareas: `workspaces` exige el workspace de la ruta también en el encabezado.
    const uploadWorkspace = uploadWorkspaceOf(path);
    if (uploadWorkspace) headers.set("X-Danil-Workspace", uploadWorkspace);
    const key = text(args.idempotencyKey);
    if (method !== "GET") {
      headers.set("Content-Type", "application/json");
      headers.set("Idempotency-Key", key && /^[\x21-\x7e]{1,128}$/.test(key) ? key : crypto.randomUUID());
    }
    let response: Response;
    try {
      response = method === "GET" ? await transport.call(path.slice(4), { headers }) : await transport.mutation(path.slice(4), { method, headers, body: JSON.stringify(args.body ?? {}) }).finally(() => { invalidateAfterWrite(queries, path); if (mutatesSessionReads(path)) invalidate(); });
    } catch (error) {
      if (!(error instanceof EdgeError)) throw refused("unavailable");
      if (error.status === 401) throw refused(error.code ?? "session_expired", { status: 401, ...(context ? { context } : {}) });
      const wait = Number(error.retryAfter);
      return { status: error.status, body: error.code ? { code: error.code } : null, ...(Number.isFinite(wait) && wait >= 0 && error.retryAfter ? { retry_after_ms: wait * 1000 } : {}) };
    }
    if (context && (response.headers.get("X-Danil-Session-Applied") !== context || response.headers.get("X-Danil-Session-Applied-Org") !== scope!.org)) {
      await response.body?.cancel();
      throw refused("session_echo_mismatch");
    }
    const body = response.status === 204 ? undefined : await response.json().catch(() => null);
    const empty = response.headers.get("X-Danil-Empty-Reason");
    const location = response.headers.get("Location");
    return { status: response.status, body, ...(empty ? { empty_reason: empty } : {}), ...(location ? { location } : {}) };
  }

  async function signOut(args: Args) {
    const context = args.context === undefined ? null : text(args.context);
    const family = args.family === undefined ? null : text(args.family);
    if ((args.context !== undefined && (!context || !OPAQUE.test(context))) || (args.family !== undefined && (!family || !OPAQUE.test(family)))) throw refused("invalid_request");
    const path = context ? `identity/contexts/${context}/logout` : family ? `identity/sessions/${family}/logout` : "identity/logout";
    invalidate();
    await transport.mutation(path, { headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() }, body: "{}" }).finally(invalidate);
    if (!context && !family) { options.expired(); return { state: "disconnected", sessions: [] }; }
    return status();
  }

  return {
    answers: (command: string) => COMMANDS.has(command),
    handle(command: string, args: Args = {}): Promise<unknown> {
      if (command === "danil_session_status") return status(args.fresh === true);
      if (command === "danil_edge_fetch") return shared(args) && (args.context === undefined || known.has(String(args.context))) ? readShared(JSON.stringify({ method: "GET", path: args.path, ...(args.context === undefined ? {} : { context: args.context }) }), args.path, args.context) : edgeRequest(args);
      if (command === "danil_sign_out") return signOut(args);
      return Promise.reject(refused("command"));
    },
    /** El contexto vigente de un (correo, organización): no se guarda, porque vence. */
    contextOf: (sub: string, org: string) => [...known].find(([, v]) => v.sub === sub && v.org === org)?.[0] ?? null,
    scopeOf: (context: string) => known.get(context) ?? null,
    last: () => last,
    /** Olvida las lecturas compartidas: el transporte la llama en cada escritura de identity o workspaces. */
    invalidate,
    /** La caché de la app: la ventana la comparte con quien lee por esta sesión. */
    queries,
    /** Lo que la ventana sondea (`refetchInterval`): el conjunto y el catálogo del riel, con su misma llave y lectura. */
    pollable: { sessions: setQuery, catalog: catalogQuery(RAIL_CATALOG) },
  };
}

export type WebSessionCommands = ReturnType<typeof webSessionCommands>;
