import {
  type Accessor,
  createComponent,
  createContext,
  createEffect,
  createMemo,
  createResource,
  createSignal,
  onCleanup,
  type ParentProps,
  useContext,
} from "solid-js";
import {
  isUnsupportedMigrationError,
  migrationFailureCause,
  migrationFingerprint,
  normalizeMigrationPayload,
  type MigrationState,
} from "./model.ts";

/** Función de invocación inyectada por el host o el shell (nunca importa Tauri directo). */
export type MigrationInvoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;

export type MigrationStoreDeps = {
  invoke: MigrationInvoke;
  /** En el navegador o cuando no hay motor local, la compuerta deja pasar sin llamar al motor. */
  enabled?: Accessor<boolean>;
  /** Cadencia de refresco mientras el motor informa `detectando` o `migrando` (ms). 0 desactiva el sondeo automático. */
  pollMs?: number;
  /** Plazo máximo por cada RPC al motor (ms). Al vencer degrada limpio a `fallido`. */
  timeoutMs?: number;
  /** Presupuesto máximo de sondeos automáticos consecutivos antes de degradar a `fallido`. */
  maxPolls?: number;
  /**
   * Mudanzas ya confirmadas, por [`migrationFingerprint`]: sobreviven a cerrar
   * la app para que una mudanza terminada no vuelva a abrir la compuerta en
   * cada arranque. Sin él, se recuerda solo mientras dura la ventana.
   */
  seen?: { has(fingerprint: string): boolean; add(fingerprint: string): void };
  /**
   * Esta máquina ya arrancó una vez sin nada que migrar. Con la marca, esperar
   * a `workspaces_startup` no bloquea: la compuerta deja pasar de inmediato y
   * consulta en segundo plano; solo se cierra si el motor reporta trabajo real.
   * Se lee una vez al crear el store y se reescribe con cada respuesta del motor.
   */
  clear?: { get(): boolean; set(value: boolean): void };
  /**
   * Plazo antes de pintar `detectando` mientras el motor no contesta (ms). Hasta
   * entonces la compuerta bloquea sin panel: queda la pantalla de carga. 0 lo pinta enseguida.
   */
  revealMs?: number;
};

type ReadResult =
  | { token: number; ok: true; state: MigrationState; fingerprint: string | null }
  | { token: number; ok: false; cause: string };

const DEFAULT_POLL_MS = 1000;
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_POLLS = 120;
const DEFAULT_REVEAL_MS = 400;

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, onTimer?: (cancel: () => void) => void): Promise<T> {
  if (timeoutMs <= 0) return promise;
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error("migration_timeout"));
    }, timeoutMs);
    const cancel = () => clearTimeout(timer);
    onTimer?.(cancel);
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        cancel();
        resolve(value);
      },
      (error) => {
        if (settled) return;
        settled = true;
        cancel();
        reject(error);
      },
    );
  });
}

/**
 * Dueño único del estado de migración local en startup.
 * No lee ni copia archivos: consulta al motor mediante `deps.invoke` y `createResource`,
 * con plazo acotado por RPC, presupuesto de sondeo y guarda de reentrancia en `retry()`.
 */
export function createMigrationStore(deps: MigrationStoreDeps) {
  const rpc = deps.invoke;
  const enabled = deps.enabled ?? (() => true);
  const pollMs = deps.pollMs ?? DEFAULT_POLL_MS;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxPolls = deps.maxPolls ?? DEFAULT_MAX_POLLS;
  const revealMs = deps.revealMs ?? DEFAULT_REVEAL_MS;
  // Foto del arranque: lo que se escribe durante esta sesión vale para el siguiente.
  const startedClear = enabled() && (deps.clear?.get() ?? false);

  let flight = 0;
  let retryInFlight = false;
  let disposed = false;
  const activeCancels = new Set<() => void>();

  onCleanup(() => {
    disposed = true;
    flight += 1;
    retryInFlight = false;
    for (const cancel of activeCancels) cancel();
    activeCancels.clear();
  });

  const [revision, setRevision] = createSignal(1);
  const [dismissed, setDismissed] = createSignal(false);
  const [acknowledged, setAcknowledged] = createSignal(false);
  const [retrying, setRetrying] = createSignal(false);
  const [polls, setPolls] = createSignal(0);
  const [budgetExceeded, setBudgetExceeded] = createSignal(false);
  const [committed, setCommitted] = createSignal<ReadResult | null>(null);
  const [revealed, setRevealed] = createSignal(revealMs <= 0);
  if (revealMs > 0) {
    const revealTimer = setTimeout(() => setRevealed(true), revealMs);
    onCleanup(() => clearTimeout(revealTimer));
  }

  const dispatch = () => {
    setRevision((n) => n + 1);
  };

  const source = createMemo<number | false>(() => {
    if (!enabled() || dismissed() || acknowledged() || budgetExceeded()) return false;
    return revision();
  });

  const [resource] = createResource<ReadResult | null, number>(source, async () => {
    const token = ++flight;
    let cancelTimeout: (() => void) | undefined;
    try {
      const payload = await withTimeout(rpc("workspaces_startup"), timeoutMs, (cancel) => {
        cancelTimeout = cancel;
        activeCancels.add(cancel);
      });
      if (disposed || token !== flight) return null;
      const fingerprint = migrationFingerprint(payload);
      const normalized = normalizeMigrationPayload(payload);
      const done = normalized.estado === "listo" || normalized.estado === "requiere-reautenticar";
      const state: MigrationState = done && fingerprint && deps.seen?.has(fingerprint)
        ? { estado: "nada-que-migrar" }
        : normalized;
      const result: ReadResult = { token, ok: true, state, fingerprint };
      deps.clear?.set(state.estado === "nada-que-migrar");
      setCommitted(result);
      return result;
    } catch (error) {
      if (disposed || token !== flight) return null;
      const unsupported = isUnsupportedMigrationError(error);
      const result: ReadResult = unsupported
        ? { token, ok: true, state: { estado: "nada-que-migrar" }, fingerprint: null }
        : { token, ok: false, cause: migrationFailureCause(error) };
      // Un fallo al preguntar no dice nada de la máquina: la marca se queda como estaba.
      if (unsupported) deps.clear?.set(true);
      setCommitted(result);
      return result;
    } finally {
      if (cancelTimeout) activeCancels.delete(cancelTimeout);
      if (token === flight) {
        retryInFlight = false;
        setRetrying(false);
      }
    }
  });

  const state = createMemo<MigrationState>(() => {
    if (!enabled() || dismissed() || acknowledged()) {
      return { estado: "nada-que-migrar" };
    }
    if (budgetExceeded()) {
      return { estado: "fallido", causa: "migration_poll_budget_exceeded" };
    }
    const latest = committed();
    if (!latest) {
      return startedClear ? { estado: "nada-que-migrar" } : { estado: "detectando" };
    }
    if (!latest.ok) {
      // Con la marca, la app ya está abierta: no saber leer al motor no es trabajo de migración.
      return startedClear ? { estado: "nada-que-migrar" } : { estado: "fallido", causa: latest.cause };
    }
    return latest.state;
  });

  const blocksStartup = createMemo(() => state().estado !== "nada-que-migrar");
  /** El panel solo se pinta con trabajo real o cuando la detección tarda de verdad. */
  const showsPanel = createMemo(() => blocksStartup() && (state().estado !== "detectando" || revealed()));

  // Efecto únicamente para sincronizar el temporizador externo de sondeo mientras el motor detecta o migra.
  createEffect(() => {
    if (pollMs <= 0) return;
    if (budgetExceeded()) return;
    const current = state();
    if (current.estado !== "migrando" && current.estado !== "detectando") return;
    if (resource.loading || !committed()) return;
    const used = polls();
    if (maxPolls > 0 && used >= maxPolls) {
      setBudgetExceeded(true);
      return;
    }
    const timer = setTimeout(() => {
      if (disposed || dismissed() || acknowledged() || budgetExceeded()) return;
      setPolls((n) => n + 1);
      dispatch();
    }, pollMs);
    onCleanup(() => clearTimeout(timer));
  });

  const actions = {
    refresh() {
      if (!enabled() || dismissed() || acknowledged() || retryInFlight) return;
      setBudgetExceeded(false);
      dispatch();
    },
    retry() {
      if (!enabled() || retryInFlight) return;
      retryInFlight = true;
      setDismissed(false);
      setAcknowledged(false);
      setBudgetExceeded(false);
      setPolls(0);
      setRetrying(true);
      dispatch();
    },
    /** Deja entrar a Danil sin migrar para que ningún fallo bloquee la app. */
    continueWithoutMigrating() {
      flight += 1;
      retryInFlight = false;
      setRetrying(false);
      setDismissed(true);
    },
    /** Confirma el cierre de la compuerta tras `listo` o `requiere-reautenticar`. */
    acknowledge() {
      const latest = committed();
      if (latest?.ok && latest.fingerprint) deps.seen?.add(latest.fingerprint);
      if (latest?.ok) deps.clear?.set(true);
      flight += 1;
      retryInFlight = false;
      setRetrying(false);
      setAcknowledged(true);
    },
  };

  return {
    state,
    blocksStartup,
    showsPanel,
    retrying,
    ...actions,
  };
}

export type MigrationStore = ReturnType<typeof createMigrationStore>;

const MigrationContext = createContext<MigrationStore>();

export function MigrationProvider(props: ParentProps<{ store: MigrationStore }>) {
  return createComponent(MigrationContext.Provider, {
    get value() {
      return props.store;
    },
    get children() {
      return props.children;
    },
  });
}

export function useMigration(): MigrationStore {
  const store = useContext(MigrationContext);
  if (!store) throw new Error("MigrationProvider ausente");
  return store;
}
