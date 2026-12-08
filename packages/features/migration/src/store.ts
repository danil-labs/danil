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
  /** Cadencia de refresco mientras el motor informa `migrando` (ms). 0 desactiva el sondeo automático. */
  pollMs?: number;
};

type FetchKind = "status" | "retry";
type ReadKey = { revision: number; kind: FetchKind };
type ReadResult = { ok: true; state: MigrationState } | { ok: false; cause: string };

const DEFAULT_POLL_MS = 1000;

/**
 * Dueño único del estado de migración local en startup.
 * No lee ni copia archivos: consulta al motor mediante `deps.invoke` y `createResource`.
 */
export function createMigrationStore(deps: MigrationStoreDeps) {
  const rpc = deps.invoke;
  const enabled = deps.enabled ?? (() => true);
  const pollMs = deps.pollMs ?? DEFAULT_POLL_MS;

  const [request, setRequest] = createSignal<ReadKey>({ revision: 1, kind: "status" });
  const [dismissed, setDismissed] = createSignal(false);
  const [acknowledged, setAcknowledged] = createSignal(false);
  const [retrying, setRetrying] = createSignal(false);

  const source = createMemo<ReadKey | false>(() => {
    if (!enabled() || dismissed() || acknowledged()) return false;
    return request();
  });

  const [resource] = createResource<ReadResult, ReadKey>(source, async (key) => {
    try {
      const payload =
        key.kind === "retry"
          ? await rpc("identity_migration_retry")
          : await rpc("identity_migration_status");
      return { ok: true, state: normalizeMigrationPayload(payload) };
    } catch (error) {
      if (isUnsupportedMigrationError(error)) {
        return { ok: true, state: { estado: "nada-que-migrar" } };
      }
      return { ok: false, cause: migrationFailureCause(error) };
    } finally {
      setRetrying(false);
    }
  });

  const state = createMemo<MigrationState>(() => {
    if (!enabled() || dismissed() || acknowledged()) {
      return { estado: "nada-que-migrar" };
    }
    const latest = resource.latest;
    if (resource.loading && !latest) {
      return { estado: "detectando" };
    }
    if (!latest) {
      return { estado: "detectando" };
    }
    if (!latest.ok) {
      return { estado: "fallido", causa: latest.cause };
    }
    return latest.state;
  });

  const blocksStartup = createMemo(() => state().estado !== "nada-que-migrar");

  // Efecto únicamente para sincronizar el temporizador externo de sondeo mientras el motor migra.
  createEffect(() => {
    if (pollMs <= 0) return;
    const current = state();
    if (current.estado !== "migrando" && current.estado !== "detectando") return;
    if (resource.loading) return;
    const timer = setTimeout(() => {
      setRequest((prev) => ({ revision: prev.revision + 1, kind: "status" }));
    }, pollMs);
    onCleanup(() => clearTimeout(timer));
  });

  const actions = {
    refresh() {
      if (!enabled() || dismissed() || acknowledged()) return;
      setRequest((prev) => ({ revision: prev.revision + 1, kind: "status" }));
    },
    retry() {
      if (!enabled()) return;
      setDismissed(false);
      setAcknowledged(false);
      setRetrying(true);
      setRequest((prev) => ({ revision: prev.revision + 1, kind: "retry" }));
    },
    /** Deja entrar a Danil sin migrar para que ningún fallo bloquee la app. */
    continueWithoutMigrating() {
      setDismissed(true);
    },
    /** Confirma el cierre de la compuerta tras `listo` o `requiere-reautenticar`. */
    acknowledge() {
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
