/**
 * Los workspaces de Danil que la persona agregó al riel, por (persona, organización),
 * según `workspace-preferences-v1` con `added` (plan de agregar workspaces, § 5 y § 6):
 * `GET /v1/workspaces/preferences`, `PUT`/`DELETE …/added/{engine_id}` y la siembra
 * atómica `PUT /v1/workspaces/preferences {added, if_version: 0}` (`409 already_initialized`).
 *
 * - 404, 501, `403 organization_selection_required`, 429, 503 o un error de red: sin lista de la
 *   cuenta. Se usa una lista local de agregados y se sube con la siembra cuando la ruta aparece.
 * - Los reintentos van con backoff acotado (30 s, 60 s, … hasta 5 min). Una organización sin workspaces
 *   (fuente asentada vacía) que responde 404 o un 403 de workspace no se sondea: la próxima `sync()`
 *   llega cuando aparezcan workspaces.
 * - Se siembra solo con `version: 0`, la fuente asentada y una lista no vacía.
 * - Mientras no hay nada que decir (`added()` es `null`), el riel conserva lo que mostraba.
 * - Una organización que no se está viendo (`deferred`) no se lee al arrancar: el riel pinta lo último que dijo la
 *   cuenta en este equipo (`seen`) o, sin eso, todos los de la organización menos los ocultos (lo que la siembra
 *   subiría). Se lee al abrirla o cuando la persona cambia algo en ella.
 * - La lectura no se repite: quien da el transporte lo hace por la caché de la app (una escritura la invalida).
 */

import { isDefinitiveWorkspace403 } from "../../../platform-client/src/machines-config.ts";

export type PreferencesReply = { status: number; body?: unknown };
/** Una llamada por operación, sin reintentos; un error de red rechaza. */
export type AddedTransport = {
  get(): Promise<PreferencesReply>;
  put(id: string): Promise<PreferencesReply>;
  remove(id: string): Promise<PreferencesReply>;
  seed(added: readonly string[]): Promise<PreferencesReply>;
};
export type AddedScope = { person: string; organization: string };
export type PendingOp = { op: "add" | "remove"; id: string };
/**
 * Lo guardado por (persona, organización): la lista local mientras falta la de la cuenta, lo que falta subir y lo
 * último que dijo la cuenta (`seen`, para pintar sin leer una organización que no se está viendo).
 */
export type AddedRecord = { local: string[] | null; pending: PendingOp[]; seen?: string[] | null };
export type AddedStore = { read(key: string): AddedRecord | null; write(key: string, record: AddedRecord): void };

const ENGINE_ID = /^[A-Za-z0-9_-]{1,128}$/;
const RETRY_FIRST_MS = 30_000;
const RETRY_CEILING_MS = 300_000;
const MAX = 500;

type Outcome = "ok" | "local" | "refused" | "conflict";

export function outcomeOf(reply: PreferencesReply): Outcome {
  if (reply.status >= 200 && reply.status < 300) return "ok";
  if (reply.status === 409) return "conflict";
  return reply.status === 422 ? "refused" : "local";
}

const codeOf = (reply: PreferencesReply) => {
  const code = (reply.body as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : null;
};

/** El cuerpo del `GET`, tolerante: `version` y `added`; sin lista válida, `null`. */
export function parsePreferences(body: unknown): { version: number; added: string[] } | null {
  const raw = body as { version?: unknown; added?: unknown } | null;
  if (!raw || !Array.isArray(raw.added)) return null;
  const version = typeof raw.version === "number" && raw.version >= 0 ? raw.version : 0;
  return { version, added: [...new Set(raw.added.filter((id): id is string => typeof id === "string" && ENGINE_ID.test(id)))] };
}

/** Agrega una operación; una pendiente del mismo id se reemplaza: solo cuenta la última intención. */
export function enqueue(pending: readonly PendingOp[], next: PendingOp): PendingOp[] {
  return [...pending.filter((p) => p.id !== next.id), next];
}

const apply = (base: Iterable<string>, pending: readonly PendingOp[]) => {
  const out = new Set(base);
  for (const p of pending) p.op === "add" ? out.add(p.id) : out.delete(p.id);
  return out;
};

/**
 * La siembra: los de Danil que la fuente asentada sirve y que el riel pintaba en este equipo,
 * menos los ocultos locales. `null` sin evidencia previa: no se siembra nada y el riel sigue
 * mostrando los de la organización, como antes. Nunca hay siembra vacía.
 */
export function seedOf(available: readonly { id: string }[], shown: ReadonlySet<string>, hidden: ReadonlySet<string>): string[] | null {
  const ids = available.map((w) => w.id).filter((id) => ENGINE_ID.test(id));
  const seed = ids.filter((id) => shown.has(id) && !hidden.has(id)).slice(0, MAX);
  return seed.length ? seed : null;
}

/** Lo que el riel muestra sin evidencia: todos los de la organización menos los ocultos. */
const shownAll = (available: readonly { id: string }[], hidden: ReadonlySet<string>) =>
  available.map((w) => w.id).filter((id) => ENGINE_ID.test(id) && !hidden.has(id)).slice(0, MAX);

/** Una lista local vacía sin cambios de la persona viene de una siembra de antes, no de quitarlos: no cuenta. */
const validLocal = (record: AddedRecord) => (record.local && (record.local.length > 0 || record.pending.length > 0) ? record.local : null);

const keyOf = (scope: AddedScope) => `${scope.person}:${scope.organization}`;

export function createAddedSync(deps: {
  transport: AddedTransport;
  /** Una elección explícita empieza vacía; solo el caso anterior adopta lo que mostraba el riel. */
  seed?: "rail" | "explicit";
  store: AddedStore;
  scope: () => AddedScope | null;
  /** Lo que sirve la organización activa, de `list_workspaces` en su máquina; `null` sin asentar. */
  available: () => readonly { id: string }[] | null;
  /** Evidencia previa de este equipo: lo que el riel pintaba (`workspaces.order`, el índice del motor). */
  shown: () => ReadonlySet<string>;
  /** Los ocultos locales (`workspaces.hidden`). */
  hidden: () => ReadonlySet<string>;
  /** La siembra respondió 204: los ids de Danil se pueden quitar de los ocultos locales. */
  onSeeded?: (ids: readonly string[]) => void;
  /** `true` mientras la organización no se está viendo: no se lee (ver arriba). */
  deferred?: () => boolean;
  onChange: () => void;
  schedule?: (run: () => void, ms: number) => void;
}) {
  let server: { key: string; added: Set<string> } | null = null;
  let settledKey: string | null = null;
  let running: Promise<void> | null = null;
  let again = false;
  let retrying = false;
  const deferred = () => deps.deferred?.() ?? false;
  /** Fallos seguidos del alcance actual: cada reintento espera el doble, hasta el techo. */
  let retryAttempt = 0;
  let failedRound = false;
  let lastKey: string | null = null;
  /** Lo que dijo la cuenta queda como `seen` del alcance (lo que se pinta sin leer mientras no se está viendo). */
  const setServer = (key: string, added: Set<string>) => {
    server = { key, added };
    const current = record(key);
    deps.store.write(key, { ...current, seen: [...added] });
  };
  const markSettled = (key: string) => {
    if (settledKey === key) return;
    settledKey = key;
    deps.onChange();
  };
  const schedule = deps.schedule ?? ((run, ms) => void setTimeout(run, ms));
  const record = (key: string): AddedRecord => deps.store.read(key) ?? { local: null, pending: [] };
  const localOf = (value: AddedRecord) => deps.seed === "explicit" ? value.local : validLocal(value);
  const retry = () => {
    failedRound = true;
    if (retrying) return;
    retrying = true;
    const wait = Math.min(RETRY_CEILING_MS, RETRY_FIRST_MS * 2 ** Math.min(retryAttempt, 16));
    retryAttempt++;
    schedule(() => {
      retrying = false;
      void sync();
    }, wait);
  };
  /** Sin workspaces en la organización: un 404 o un 403 de workspace no cambia hasta que llegue uno. */
  const noWorkspaces = (reply: PreferencesReply) => {
    const available = deps.available();
    if (available === null || available.length > 0) return false;
    return reply.status === 404 || (reply.status === 403 && isDefinitiveWorkspace403(codeOf(reply)));
  };

  /**
   * Con qué se siembra: la lista local, la evidencia de este equipo o, si la persona ya cambió
   * algo, lo que el riel mostraba. `null` mientras no hay de dónde: el riel sigue como estaba.
   */
  function baseFor(key: string): string[] | null {
    const current = record(key);
    const local = localOf(current);
    if (local) return local;
    const available = deps.available();
    if (!available) return null;
    if (deps.seed === "explicit") return [];
    return seedOf(available, deps.shown(), deps.hidden()) ?? (current.pending.length ? shownAll(available, deps.hidden()) : null);
  }

  /** Sin la cuenta: la lista local nace con la misma regla que la siembra, una vez asentada la fuente. */
  function keepLocal(key: string) {
    const current = record(key);
    if (localOf(current)) return;
    const base = baseFor(key);
    deps.store.write(key, { ...current, local: base ? [...apply(base, current.pending)] : null });
    deps.onChange();
  }

  /** Sube lo pendiente en orden; `false` si hay que esperar al reintento. */
  async function flush(key: string): Promise<boolean> {
    for (;;) {
      const [first] = record(key).pending;
      if (!first) return true;
      const reply = await (first.op === "add" ? deps.transport.put(first.id) : deps.transport.remove(first.id));
      const outcome = outcomeOf(reply);
      if (outcome === "local") return false;
      if (outcome === "refused" && codeOf(reply) === "too_many") await prune(key);
      const after = record(key);
      deps.store.write(key, { ...after, pending: after.pending.filter((p) => p.id !== first.id || p.op !== first.op) });
    }
  }

  /** Con `422 too_many`, se quitan de la cuenta los ids que la fuente asentada ya no sirve. */
  async function prune(key: string) {
    const available = deps.available();
    if (!available || server?.key !== key) return;
    const served = new Set(available.map((w) => w.id));
    for (const id of [...server.added]) if (!served.has(id) && outcomeOf(await (deps.transport.remove(id))) === "ok") server.added.delete(id);
  }

  async function once(): Promise<void> {
    const scope = deps.scope();
    if (!scope) {
      if (server) (server = null), deps.onChange();
      return;
    }
    const key = keyOf(scope);
    if (lastKey !== key) (lastKey = key), (retryAttempt = 0);
    if (server && server.key !== key) (server = null), deps.onChange();
    // Un error de red cuenta como una ruta ausente.
    let seeding: string[] | null = null;
    const reply = await deps.transport.get().catch((): PreferencesReply => ({ status: 0 }));
    const read = outcomeOf(reply) === "ok" ? parsePreferences(reply.body) : null;
    if (!read) {
      keepLocal(key);
      markSettled(key);
      if (noWorkspaces(reply)) return;
      return retry();
    }
    // Sin fila, o una fila en `version` 1 sin ids: quitar uno exige haberlo agregado antes, así que nunca tuvo nada.
    if (read.version === 0 || (read.version === 1 && read.added.length === 0)) {
      const base = baseFor(key);
      const current = record(key);
      if (!base) {
        // Sin evidencia (o sin fuente) no se siembra: el riel sigue mostrando los de la organización.
        if (current.local) deps.store.write(key, { ...current, local: null });
        server = null;
        if (deps.available()) settledKey = key;
        deps.onChange();
        if (!deps.available()) retry();
        return;
      }
      const seed = [...apply(base, current.pending)];
      if (!seed.length) {
        // La persona los quitó todos antes de tener cuenta: se queda la lista local vacía, sin sembrar.
        deps.store.write(key, { ...current, local: [] });
        server = null;
        settledKey = key;
        deps.onChange();
        return;
      }
      if (read.version === 0) {
        const sent = await (deps.transport.seed(seed)).catch((): PreferencesReply => ({ status: 0 }));
        const outcome = outcomeOf(sent);
        if (outcome === "ok") {
          deps.store.write(key, { local: null, pending: [] });
          setServer(key, new Set(seed));
          settledKey = key;
          deps.onSeeded?.(seed);
          deps.onChange();
          return;
        }
        if (outcome === "conflict") return void (again = true);
        keepLocal(key);
        markSettled(key);
        return retry();
      }
      // La fila ya existe vacía: la siembra va id por id.
      deps.store.write(key, { local: null, pending: seed.reduce((all, id) => enqueue(all, { op: "add", id }), current.pending.filter((p) => p.op !== "remove")) });
      seeding = seed;
    }
    // La lectura es de antes de subir lo pendiente: se le aplica lo que estaba pendiente al leer.
    const uploaded = record(key).pending;
    if (!(await flush(key))) {
      setServer(key, apply(apply(read.added, uploaded), record(key).pending));
      settledKey = key;
      deps.onChange();
      return retry();
    }
    const current = record(key);
    if (current.local) deps.store.write(key, { ...current, local: null });
    setServer(key, apply(apply(read.added, uploaded), record(key).pending));
    settledKey = key;
    if (seeding) deps.onSeeded?.(seeding);
    deps.onChange();
  }

  /** Lee y sube; una llamada durante otra pide una vuelta más, y la promesa cubre todas. */
  function sync(): Promise<void> {
    // Una organización que no se está viendo no se lee; lo pendiente de la persona sí se sube.
    const scope = deps.scope();
    if (!running && deferred() && !(scope && record(keyOf(scope)).pending.length)) return Promise.resolve();
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      do {
        again = false;
        failedRound = false;
        await once().catch(() => retry());
        if (!failedRound) retryAttempt = 0;
      } while (again);
    })().finally(() => {
      running = null;
    });
    return running;
  }

  function change(id: string, op: PendingOp["op"]) {
    const scope = deps.scope();
    if (!scope) return;
    const key = keyOf(scope);
    const current = record(key);
    const kept = localOf(current);
    const local = kept ? [...apply(kept, [{ op, id }])] : null;
    deps.store.write(key, { local, pending: enqueue(current.pending, { op, id }) });
    retryAttempt = 0;
    if (server?.key === key) op === "add" ? server.added.add(id) : server.added.delete(id);
    deps.onChange();
    void sync();
  }

  return {
    /** Los agregados de la organización activa; `null` si aún no se sabe (el riel no se vacía). */
    added: (): ReadonlySet<string> | null => {
      const scope = deps.scope();
      if (!scope) return null;
      const key = keyOf(scope);
      if (server?.key === key) return server.added;
      const current = record(key);
      const local = localOf(current);
      if (local) return new Set(local);
      if (!deferred()) return null;
      if (current.seen) return apply(current.seen, current.pending);
      const available = deps.available();
      if (!available) return null;
      return apply(deps.seed === "explicit" ? [] : shownAll(available, deps.hidden()), current.pending);
    },
    /** `true` cuando la primera comprobación del alcance actual ya terminó (con lista, sin sembrar o fallida). */
    settled: (): boolean => {
      const scope = deps.scope();
      if (scope && deferred() && deps.available() !== null) return true;
      return !!scope && settledKey === keyOf(scope);
    },
    sync,
    add: (id: string) => change(id, "add"),
    remove: (id: string) => change(id, "remove"),
  };
}
