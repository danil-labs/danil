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
};

type FetchKind = "status" | "retry";
type ReadResult =
  | { token: number; ok: true; state: MigrationState }
  | { token: number; ok: false; cause: string };

const DEFAULT_POLL_MS = 1000;
const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_POLLS = 120;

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

  const [requestKey, setRequestKey] = createSignal<string>("1:status");
  const [dismissed, setDismissed] = createSignal(false);
  const [acknowledged, setAcknowledged] = createSignal(false);
  const [retrying, setRetrying] = createSignal(false);
  const [polls, setPolls] = createSignal(0);
  const [budgetExceeded, setBudgetExceeded] = createSignal(false);
  const [committed, setCommitted] = createSignal<ReadResult | null>(null);

  let revision = 1;
  const dispatch = (kind: FetchKind) => {
    revision += 1;
    setRequestKey(`${revision}:${kind}`);
  };

  const source = createMemo<string | false>(() => {
    if (!enabled() || dismissed() || acknowledged() || budgetExceeded()) return false;
    return requestKey();
  });

  const [resource] = createResource<ReadResult | null, string>(source, async (key) => {
    const kind: FetchKind = key.endsWith(":retry") ? "retry" : "status";
    const token = ++flight;
    let cancelTimeout: (() => void) | undefined;
    try {
      const call =
        kind === "retry"
          ? rpc("identity_migration_retry")
          : rpc("identity_migration_status");
      const payload = await withTimeout(call, timeoutMs, (cancel) => {
        cancelTimeout = cancel;
        activeCancels.add(cancel);
      });
      if (disposed || token !== flight) return null;
      const result: ReadResult = { token, ok: true, state: normalizeMigrationPayload(payload) };
      setCommitted(result);
      return result;
    } catch (error) {
      if (disposed || token !== flight) return null;
      const result: ReadResult = isUnsupportedMigrationError(error)
        ? { token, ok: true, state: { estado: "nada-que-migrar" } }
        : { token, ok: false, cause: migrationFailureCause(error) };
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
      return { estado: "detectando" };
    }
    if (!latest.ok) {
      return { estado: "fallido", causa: latest.cause };
    }
    return latest.state;
  });

  const blocksStartup = createMemo(() => state().estado !== "nada-que-migrar");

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
      dispatch("status");
    }, pollMs);
    onCleanup(() => clearTimeout(timer));
  });

  const actions = {
    refresh() {
      if (!enabled() || dismissed() || acknowledged() || retryInFlight) return;
      setBudgetExceeded(false);
      dispatch("status");
    },
    retry() {
      if (!enabled() || retryInFlight) return;
      retryInFlight = true;
      setDismissed(false);
      setAcknowledged(false);
      setBudgetExceeded(false);
      setPolls(0);
      setRetrying(true);
      dispatch("retry");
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
      flight += 1;
      retryInFlight = false;
      setRetrying(false);
      setAcknowledged(true);
    },
  };

  return {
    state,
    blocksStartup,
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
