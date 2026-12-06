/**
 * El estado de los paquetes de agentes de un workspace, sin framework: lo envuelven el store de
 * Solid de la ventana (`agent-packages-store.ts`) y la pantalla de React del teléfono. Un 404 o
 * 501 de lectura se reintenta solo con espera creciente (regla 10); la siembra, hasta
 * `SEED_ATTEMPTS` veces con la misma `Idempotency-Key`, y después pide un reintento manual.
 *
 * Con una lectura buena guardada (`agent-packages-cache.ts`) la vista sale de ella al instante y la
 * relectura espera a que la ventana repose (`idle`): una sola petición (`agents/files`) si el `commit`
 * no cambió, y solo los archivos cuyo `oid` cambió si sí.
 */
import { installedAgents, type PackageRow } from "../model/agent-packages.ts";
import {
  installAgentPackage,
  loadAgentCatalog,
  loadAgentDescriptions,
  snapshotView,
  type CatalogSnapshot,
  type InstallOutcome,
  type PackagesScope,
  type PackagesView,
} from "./agent-packages.ts";
import { storageCatalogCache, type CatalogCache } from "./agent-packages-cache.ts";

export const FIRST_RETRY_MS = 5_000;
export const MAX_RETRY_MS = 60_000;
/** Intentos automáticos de `POST seed` que contestan `not_yet` antes de pedir un reintento manual. */
export const SEED_ATTEMPTS = 4;
/**
 * Lecturas seguidas que contestan `not_yet` antes de parar el sondeo (~4 min con las esperas de 5 s a 60 s).
 * Decisión de producto de `danil-workspace#389` (E6): corta los bucles 404/501 en segundo plano; el sondeo se
 * retoma al volver la pestaña a la vista, al cambiar de workspace o con `reload()`.
 */
export const LOAD_ATTEMPTS = 8;

/** Lo que la tarjeta dice después de pedir la instalación. */
export type InstallNotice =
  | Exclude<InstallOutcome["kind"], "installed">
  /** Se agotaron los reintentos automáticos: el botón vuelve para reintentar a mano. */
  | "retry_exhausted"
  | null;

export type AgentPackagesSnapshot = {
  view: PackagesView | null;
  /** El rol de la persona en el workspace (`null`: no se sabe; `undefined`: todavía se está leyendo). */
  role: string | null | undefined;
  installing: boolean;
  notice: InstallNotice;
  /** El código del último `forbidden` o `error` de la instalación. */
  noticeCode: string | null;
  /** Las descripciones de `agent.md`, solo después de `describe` (abrir el detalle). */
  descriptions: Readonly<Record<string, string | null>>;
};

type Timer = { cancel: () => void };
export type ControllerDeps = {
  /** Una `Idempotency-Key` nueva por intento de instalación. */
  newKey?: () => string;
  /** Tras una instalación confirmada (la ventana avisa a la lista de agentes). */
  onInstalled?: () => void;
  schedule?: (run: () => void, ms: number) => Timer;
  /** La pestaña no se ve: no se sondea. Por omisión, `document.visibilityState`. */
  hidden?: () => boolean;
  /** La última lectura buena por (contexto, workspace). Por omisión, `localStorage` si lo hay. */
  cache?: CatalogCache;
  /** Cuándo releer lo que ya se pintó de `cache`: por omisión, en reposo tras el primer pintado. */
  idle?: (run: () => void) => Timer;
};

const EMPTY: AgentPackagesSnapshot = { view: null, role: null, installing: false, notice: null, noticeCode: null, descriptions: {} };
const scopeKey = (scope: PackagesScope | null) => (scope ? `${scope.context}\u0000${scope.workspace}` : null);
const defaultSchedule = (run: () => void, ms: number): Timer => {
  const id = setTimeout(run, ms);
  return { cancel: () => clearTimeout(id) };
};
/** Sin `requestIdleCallback` (WKWebView, jsdom), lo que tarda en pintarse un primer cuadro y un poco más. */
const IDLE_TIMEOUT_MS = 2_000;
const NO_IDLE_FALLBACK_MS = 300;
const defaultIdle = (run: () => void): Timer => {
  type Idle = { requestIdleCallback?: (cb: () => void, o: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
  const g = globalThis as Idle;
  if (g.requestIdleCallback) {
    const id = g.requestIdleCallback(run, { timeout: IDLE_TIMEOUT_MS });
    return { cancel: () => g.cancelIdleCallback?.(id) };
  }
  return defaultSchedule(run, NO_IDLE_FALLBACK_MS);
};
/** Aleatoria y no predecible: `randomUUID` o, sin él, 16 bytes de `getRandomValues`. */
const defaultKey = () => {
  const crypto = globalThis.crypto;
  if (crypto?.randomUUID) return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
};

export function agentPackagesController(deps: ControllerDeps = {}) {
  const schedule = deps.schedule ?? defaultSchedule;
  const newKey = deps.newKey ?? defaultKey;
  const hidden = deps.hidden ?? (() => typeof document !== "undefined" && document.visibilityState === "hidden");
  const cache = deps.cache ?? storageCatalogCache();
  const idle = deps.idle ?? defaultIdle;
  /** La última lectura buena del `scope` actual (de `cache` o de esta sesión). */
  let known: CatalogSnapshot | null = null;
  let scope: PackagesScope | null = null;
  let snapshot = EMPTY;
  let generation = 0;
  let loadTimer: Timer | null = null;
  let seedTimer: Timer | null = null;
  let loadDelay = FIRST_RETRY_MS;
  let loadTries = 0;
  /** Hay una lectura pendiente que no se programó por pestaña oculta o por agotar los intentos. */
  let parked = false;
  const listeners = new Set<() => void>();

  const set = (patch: Partial<AgentPackagesSnapshot>) => {
    snapshot = { ...snapshot, ...patch };
    for (const listener of [...listeners]) listener();
  };
  const cancel = () => {
    loadTimer?.cancel();
    seedTimer?.cancel();
    loadTimer = seedTimer = null;
  };

  let loading = false;
  async function load(current: number) {
    const selected = scope;
    if (!selected) return;
    loadTimer?.cancel();
    loadTimer = null;
    loading = true;
    parked = false;
    try {
      // El manifiesto y los `agent.json` van en paralelo: la lista sale con sus caras declaradas, sin pasar
      // antes por el respaldo de planetas. Solo un `agent.json` que se reintenta la publica antes (`early`).
      const read = await loadAgentCatalog(selected, known, (early) => {
        if (current === generation) set({ view: early });
      }).catch(() => ({ view: { kind: "not_yet" } as PackagesView, snapshot: null, unchanged: false }));
      if (current !== generation) return;
      const next = read.view;
      if (next.kind === "ready") {
        if (read.snapshot && !read.unchanged) {
          known = read.snapshot;
          cache.write(scopeKey(selected) as string, read.snapshot);
        }
        // El mismo `commit` que ya se pintó: la vista no cambia y nadie recalcula.
        if (!read.unchanged || snapshot.view?.kind !== "ready") set({ view: next });
        loadDelay = FIRST_RETRY_MS;
        loadTries = 0;
        return;
      }
      // Mientras no contesta, se conserva la última lectura buena.
      set({ view: next.kind === "not_yet" && snapshot.view?.kind === "ready" ? snapshot.view : next });
      if (next.kind === "not_yet") {
        loadTries++;
        if (hidden() || loadTries >= LOAD_ATTEMPTS) {
          parked = true;
        } else {
          loadTimer = schedule(() => {
            // Una pestaña oculta no sondea: se aparca hasta que se vea.
            if (hidden()) { parked = true; loadTimer = null; return; }
            void load(current);
          }, loadDelay);
          loadDelay = Math.min(loadDelay * 2, MAX_RETRY_MS);
        }
      } else { loadDelay = FIRST_RETRY_MS; loadTries = 0; }
    } finally {
      if (current === generation) loading = false;
    }
  }

  const onVisible = () => {
    if (!parked || hidden() || !scope || snapshot.installing || loading) return;
    loadTries = 0;
    loadDelay = FIRST_RETRY_MS;
    void load(generation);
  };
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisible);

  async function attempt(current: number, key: string, tries: number, delay: number) {
    const selected = scope;
    if (!selected) return;
    seedTimer = null;
    const outcome = await installAgentPackage(selected, key).catch((): InstallOutcome => ({ kind: "not_yet" }));
    if (current !== generation) return;
    if (outcome.kind === "not_yet") {
      if (tries + 1 >= SEED_ATTEMPTS) {
        set({ installing: false, notice: "retry_exhausted", noticeCode: null });
        return;
      }
      // La siembra es idempotente y repite su clave: reintentar no duplica nada.
      set({ notice: "not_yet", noticeCode: null });
      seedTimer = schedule(() => void attempt(current, key, tries + 1, Math.min(delay * 2, MAX_RETRY_MS)), delay);
      return;
    }
    if (outcome.kind === "installed") {
      set({ installing: false, notice: null, noticeCode: null });
      deps.onInstalled?.();
      await load(current);
      return;
    }
    set({ installing: false, notice: outcome.kind, noticeCode: "code" in outcome ? outcome.code : null });
  }

  return {
    get: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    /** Cambiar de contexto o de workspace descarta lo anterior (incluida una instalación en curso). */
    setScope(next: PackagesScope | null) {
      const same = scopeKey(next) === scopeKey(scope);
      scope = next;
      if (same) {
        if (snapshot.role !== (next ? next.role : null)) set({ role: next ? next.role : null });
        return;
      }
      generation++;
      cancel();
      loadDelay = FIRST_RETRY_MS;
      loadTries = 0;
      parked = false;
      known = next ? cache.read(scopeKey(next) as string) : null;
      snapshot = { ...EMPTY, role: next ? next.role : null, view: known ? snapshotView(known) : null };
      set({});
      if (!next) return;
      if (!known) {
        void load(generation);
        return;
      }
      // Ya pintado de la última lectura buena: la relectura no compite con el arranque.
      const current = generation;
      loadTimer = idle(() => {
        loadTimer = null;
        if (current === generation && !loading) void load(current);
      });
    },
    /** Vuelve a leer el árbol (otra pantalla cambió el workspace); no durante una instalación. */
    reload() {
      // Con una lectura en vuelo no se pide otra: varias superficies comparten este estado.
      if (scope && !snapshot.installing && !loading) { loadTries = 0; void load(generation); }
    },
    install() {
      if (!scope || snapshot.installing) return;
      set({ installing: true, notice: null, noticeCode: null });
      void attempt(generation, newKey(), 0, FIRST_RETRY_MS);
    },
    /** Lee las descripciones de los agentes instalados (al abrir el detalle). */
    async describe(rows?: readonly PackageRow[]) {
      const selected = scope;
      const view = snapshot.view;
      if (!selected || view?.kind !== "ready") return;
      const current = generation;
      const read = await loadAgentDescriptions(selected, installedAgents(rows ?? view.rows));
      if (current === generation) set({ descriptions: { ...snapshot.descriptions, ...read } });
    },
    /** Corta lecturas y reintentos. Un `setScope` posterior vuelve a empezar (remontar en React). */
    dispose() {
      generation++;
      cancel();
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisible);
      scope = null;
      snapshot = { ...snapshot, installing: false };
    },
  };
}

export type AgentPackagesController = ReturnType<typeof agentPackagesController>;

/**
 * Un solo estado por (contexto, workspace) para todas las superficies que lo piden (el riel y
 * Configuración en la ventana; el proveedor y la pantalla de paquetes en `/m`): una lectura de `files`
 * y del manifiesto, una verdad. Cada `acquire` suma una referencia y `release` la quita; con la última,
 * el controlador se descarta. El rol no vive aquí: cada superficie decide con el suyo.
 */
const shared = new Map<string, { controller: AgentPackagesController; refs: number }>();
export function acquireAgentPackages(scope: PackagesScope, deps: ControllerDeps = {}) {
  const key = scopeKey(scope) as string;
  let entry = shared.get(key);
  if (!entry) {
    const controller = agentPackagesController(deps);
    controller.setScope(scope);
    entry = { controller, refs: 0 };
    shared.set(key, entry);
  }
  entry.refs++;
  const held = entry;
  let released = false;
  return {
    controller: held.controller,
    release() {
      if (released) return;
      released = true;
      held.refs--;
      if (held.refs > 0) return;
      held.controller.dispose();
      if (shared.get(key) === held) shared.delete(key);
    },
  };
}
