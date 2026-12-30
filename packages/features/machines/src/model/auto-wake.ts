import { FleetError, memberKey, type Fleet, type MachineInfo, type WakeResult } from "./fleet/index.ts";
import { classifyTicketAdmissionFailure, type RelayAdmission, type TicketAdmissionReply } from "./relay-frames.ts";

/** `admitted`: no hizo falta encender, una admisión del mismo contexto ya abre la sesión (`ticket-claims.ts`). */
export type WakeAdmissionReply = { kind: "ok"; value: RelayAdmission } | { kind: "admitted" } | TicketAdmissionReply;

/** Resuelve un `wake` en web preservando la distinción entre `not_remotely_startable`, bloqueo y transitorio. */
export async function resolveWebWake(options: {
  permitted: boolean;
  wake: () => Promise<WakeAdmissionReply>;
  onRefresh: () => void;
  /** Un `401`: quien lo pasa decide cuándo releer (enfriamiento por contexto, P0-1); sin él, `onRefresh`. */
  onUnauthorized?: () => void;
  onUnstartable: () => void;
}): Promise<WakeResult> {
  if (!options.permitted) return "not_startable";
  const answer = await options.wake();
  if (answer.kind === "admitted") return true;
  if (answer.kind === "error" && answer.code === "aborted") return false;
  if (answer.kind === "unauthorized") (options.onUnauthorized ?? options.onRefresh)();
  if (answer.kind === "ok") {
    options.onRefresh();
    return { ok: true, admission: answer.value };
  }
  const failure = classifyTicketAdmissionFailure(answer);
  if (failure.kind === "blocked" && failure.code !== "machine_stopped") options.onUnstartable();
  return answer.kind === "error" && answer.code === "not_remotely_startable" ? "not_startable" : false;
}

const AUTO_WAKE_BACKOFF_MS = [5_000, 15_000, 30_000] as const;

const DEFINITIVE_WAKE_CODES = new Set(["machine_unreachable", "not_remotely_startable", "license_required"]);

function isDefinitiveWakeFailure(error: unknown): boolean {
  if (error instanceof FleetError) {
    if (error.code === "machine_off" && !error.canWake) return true;
    if (DEFINITIVE_WAKE_CODES.has(error.code)) return true;
    return typeof error.detail === "string" && DEFINITIVE_WAKE_CODES.has(error.detail);
  }
  if (error && typeof error === "object") {
    const e = error as { code?: unknown; detail?: unknown };
    return (typeof e.code === "string" && DEFINITIVE_WAKE_CODES.has(e.code))
      || (typeof e.detail === "string" && DEFINITIVE_WAKE_CODES.has(e.detail));
  }
  return false;
}

type Timer = ReturnType<typeof setTimeout>;

export type AutoWakeOptions = {
  fleet: () => Fleet;
  /** Lectura en vivo del contexto y workspace activos al vencer un reintento programado. */
  activeTarget?: () => { context: string | null; workspace: string | null };
  onAwake?: (machine: MachineInfo) => void;
  onSettled?: () => void;
  /** Un autoencendido del contexto activo: la ventana cierra los enlaces de las otras organizaciones y abre los suyos. */
  onActive?: (context: string) => void;
  setTimer?: (run: () => void, ms: number) => Timer;
  clearTimer?: (handle: Timer) => void;
};

/**
 * Despierta en segundo plano las VMs hospedadas del contexto activo con reintento acotado
 * ante fallos recuperables (`machine_timeout`, `machine_lost`, `start_failed`) y cancela
 * cualquier temporizador al encender, cambiar de contexto o cerrar.
 */
export function createAutoWaker(options: AutoWakeOptions) {
  const setTimer = options.setTimer ?? ((run, ms) => setTimeout(run, ms));
  const clearTimer = options.clearTimer ?? ((handle) => clearTimeout(handle));
  // Resuelve a `null` si encendió o al error si falló: así `wake()` en segundo plano nunca crea rechazos sin manejar y `wakeNow()` puede propagar el fallo.
  const inflight = new Map<string, Promise<unknown>>();
  const failures = new Map<string, number>();
  const timers = new Map<string, Timer>();
  const unstartable = new Set<string>();
  let activeScope: string | null = null;
  let activeWorkspace: string | null = null;
  let closed = false;

  const cancelTimer = (key: string) => {
    const handle = timers.get(key);
    if (handle === undefined) return;
    clearTimer(handle);
    timers.delete(key);
  };

  const resetKey = (key: string) => {
    cancelTimer(key);
    failures.delete(key);
  };

  const cancelAllTimers = () => {
    for (const handle of timers.values()) clearTimer(handle);
    timers.clear();
  };

  const eligibleFor = (
    fleet: Fleet,
    m: MachineInfo,
    workspace: string | null,
    filter?: (machine: MachineInfo) => boolean,
  ): boolean => {
    const power = fleet.power(m.id, m.context);
    // Admitimos `starting` del inventario para pedir el ticket 201; `inflight` y `Fleet` deduplican encendidos locales.
    if (!m.wakes || m.child || power === "on" || power === "outdated") return false;
    if (filter && !filter(m)) return false;
    if (workspace) {
      if (m.hosted === false && fleet.lists(m.id, workspace) !== true) return false;
      if (m.organization && !m.organization.workspaces.some((w) => w.id === workspace)) return false;
      if (m.linked && !m.linked.has(workspace)) return false;
    } else if (m.hosted === false) {
      return false;
    }
    return true;
  };

  const startWake = (
    fleet: Fleet,
    m: MachineInfo,
    context: string,
    opts?: { auto?: boolean; filter?: (machine: MachineInfo) => boolean },
  ): Promise<unknown> | null => {
    const key = memberKey(m.id, m.context);
    const existing = inflight.get(key);
    if (existing) return existing;
    if (opts?.auto) {
      if (unstartable.has(key) || timers.has(key)) return null;
      if ((failures.get(key) ?? 0) > AUTO_WAKE_BACKOFF_MS.length) return null;
    } else {
      unstartable.delete(key);
      resetKey(key);
    }
    const run: Promise<unknown> = fleet
      .wake(m.id, m.context)
      .then(() => {
        inflight.delete(key);
        unstartable.delete(key);
        resetKey(key);
        if (!closed) options.onAwake?.(m);
        return null;
      })
      .catch((error) => {
        inflight.delete(key);
        if (closed) return error;
        // Fallos definitivos (sin wake, inalcanzable o sin licencia) detienen el autoencendido.
        if (unstartable.has(key) || isDefinitiveWakeFailure(error)) {
          unstartable.add(key);
          resetKey(key);
          return error;
        }
        if (!opts?.auto) return error;
        const count = failures.get(key) ?? 0;
        failures.set(key, count + 1);
        if (count >= AUTO_WAKE_BACKOFF_MS.length) return error;
        const delay = AUTO_WAKE_BACKOFF_MS[count];
        cancelTimer(key);
        timers.set(
          key,
          setTimer(() => {
            timers.delete(key);
            if (closed) return;
            const live = options.activeTarget ? options.activeTarget() : { context: activeScope, workspace: activeWorkspace };
            if (!live.context || live.context !== context) return;
            wake(live.context, live.workspace, opts);
          }, delay),
        );
        return error;
      })
      .finally(() => {
        inflight.delete(key);
        if (!closed) options.onSettled?.();
      });
    inflight.set(key, run);
    return run;
  };

  const wake = (
    context: string | undefined,
    workspace: string | null,
    opts?: { auto?: boolean; filter?: (machine: MachineInfo) => boolean },
  ) => {
    if (closed || !context) return;
    if (opts?.auto) {
      options.onActive?.(context);
      if (activeScope !== context) {
        cancelAllTimers();
        activeScope = context;
      }
      activeWorkspace = workspace;
    }
    const fleet = options.fleet();
    for (const m of fleet.machines(context)) {
      if (!eligibleFor(fleet, m, workspace, opts?.filter)) continue;
      startWake(fleet, m, context, opts);
    }
  };

  /** Encendido implícito disparado por una escritura o envío (sin botón manual): reutiliza el flujo E4 y espera a que esté lista. */
  const wakeNow = async (
    context: string | undefined,
    workspace: string | null,
    opts?: { filter?: (machine: MachineInfo) => boolean },
  ): Promise<void> => {
    if (closed || !context) return;
    const fleet = options.fleet();
    const list = fleet.machines(context).filter((m) => !opts?.filter || opts.filter(m));
    const runs: Promise<unknown>[] = [];
    for (const m of list) {
      if (!eligibleFor(fleet, m, workspace, opts?.filter)) continue;
      const run = startWake(fleet, m, context, { filter: opts?.filter });
      if (run) runs.push(run);
    }
    if (runs.length === 0) {
      if (list.some((m) => fleet.power(m.id, m.context) === "on")) return;
      const suspended = list.find((m) => fleet.state(m.id, m.context) === "suspended");
      if (suspended) throw new FleetError("machine_suspended", suspended.id, "machine_suspended", false);
      return;
    }
    const outcomes = await Promise.all(runs);
    const firstError = outcomes.find((o) => o !== null);
    if (firstError !== undefined && !list.some((m) => fleet.power(m.id, m.context) === "on")) {
      throw firstError;
    }
  };

  return {
    wake,
    wakeNow,
    onPowerChange(machine: string, context: string | undefined, power: string) {
      if (power === "on") {
        const key = memberKey(machine, context);
        unstartable.delete(key);
        resetKey(key);
      }
    },
    markUnstartable(machine: string, context: string | undefined) {
      const key = memberKey(machine, context);
      unstartable.add(key);
      resetKey(key);
    },
    pruneContexts(validContexts: Iterable<string>) {
      const valid = new Set(validContexts);
      if (activeScope && !valid.has(activeScope)) {
        cancelAllTimers();
        activeScope = null;
      }
    },
    close() {
      closed = true;
      cancelAllTimers();
      failures.clear();
      unstartable.clear();
    },
  };
}
