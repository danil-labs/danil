/**
 * Protección acotada de arranques recién enviados (`send_message`, `run_shell_command`,
 * `answer_shell_output`) frente a `reconcileActiveTurns()`.
 *
 * Evita dos bugs del `Map<string, symbol>` anterior:
 * 1. Mientras el RPC sigue en vuelo (`sending`), el turno queda protegido sin vencer
 *    (p. ej. si una VM apagada tarda en despertar). En cuanto el RPC regresa (`accept`),
 *    la protección dura solo `graceMs` y al vencer dispara `onExpire` para que
 *    `reconcileActiveTurns()` asiente turnos cerrados cuyo `done` se perdió.
 * 2. Si `started`, `shell_started`, `done` o `list_active_turns` ya confirmó o cerró
 *    el turno mientras el RPC estaba en vuelo, `accept()` no vuelve a insertar el bloqueo.
 */

export const PENDING_START_GRACE_MS = 20_000;

type Entry = {
  token: symbol;
  /** `null` mientras el RPC sigue en vuelo; marca temporal en ms una vez aceptado. */
  expiresAt: number | null;
  cancel: (() => void) | null;
};

export type PendingStartsOptions = {
  graceMs?: number;
  now?: () => number;
  schedule?: (run: () => void, ms: number) => () => void;
  onExpire?: (session: string) => void;
};

const defaultSchedule = (run: () => void, ms: number) => {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
};

export function createPendingStarts(options: PendingStartsOptions = {}) {
  const graceMs = Math.max(1, options.graceMs ?? PENDING_START_GRACE_MS);
  const now = options.now ?? Date.now;
  const schedule = options.schedule ?? defaultSchedule;
  const entries = new Map<string, Entry>();
  const confirmedTokens = new Map<symbol, number>();
  /** Sesiones confirmadas por `started`/`list_active_turns` antes de que volviera `send_message` (tareas nuevas sin id previo). */
  const recentlyConfirmed = new Map<string, number>();

  const pruneConfirmed = (at: number) => {
    for (const [session, ts] of recentlyConfirmed) {
      if (at - ts >= graceMs) recentlyConfirmed.delete(session);
    }
    for (const [token, ts] of confirmedTokens) {
      if (at - ts >= graceMs) confirmedTokens.delete(token);
    }
  };

  const remove = (session: string, markConfirmed: boolean): boolean => {
    const existing = entries.get(session);
    if (!existing) return false;
    existing.cancel?.();
    entries.delete(session);
    if (markConfirmed) {
      const at = now();
      if (confirmedTokens.size >= 32) pruneConfirmed(at);
      confirmedTokens.set(existing.token, at);
    }
    return true;
  };

  return {
    /** Registra un envío en vuelo: no caduca hasta que `accept` marque que el RPC regresó. */
    begin(session: string, token: symbol = Symbol()): symbol {
      const existing = entries.get(session);
      existing?.cancel?.();
      recentlyConfirmed.delete(session);
      entries.set(session, { token, expiresAt: null, cancel: null });
      return token;
    },

    /**
     * El RPC ya aceptó el turno: activa una ventana de gracia acotada.
     * Si el turno ya había sido confirmado o cerrado mientras el RPC iba en vuelo, no re-inserta.
     */
    accept(session: string, token: symbol): boolean {
      if (confirmedTokens.delete(token)) return false;
      const existing = entries.get(session);
      if (existing && existing.token !== token) return false;
      const at = now();
      if (!existing) {
        const confirmedAt = recentlyConfirmed.get(session);
        if (confirmedAt !== undefined && at - confirmedAt < graceMs) {
          recentlyConfirmed.delete(session);
          return false;
        }
      }
      existing?.cancel?.();
      const expiresAt = at + graceMs;
      const cancel = schedule(() => {
        const current = entries.get(session);
        if (current?.token !== token) return;
        entries.delete(session);
        options.onExpire?.(session);
      }, graceMs);
      entries.set(session, { token, expiresAt, cancel });
      return true;
    },

    /**
     * El motor confirmó el arranque (`started`, `shell_started` o presente en `list_active_turns`).
     * Devuelve `true` si el arranque había sido registrado por esta ventana.
     */
    confirm(session: string): boolean {
      const had = remove(session, true);
      if (!had) {
        const at = now();
        if (recentlyConfirmed.size >= 32) pruneConfirmed(at);
        recentlyConfirmed.set(session, at);
      }
      return had;
    },

    /** El turno cerró o se detuvo: libera cualquier protección y evita que un `accept` tardío la reactive. */
    clear(session: string): boolean {
      recentlyConfirmed.delete(session);
      return remove(session, true);
    },

    /** Cancela un envío fallido solo si sigue siendo el intento vigente de esa sesión. */
    cancelToken(session: string, token: symbol): void {
      const existing = entries.get(session);
      if (existing?.token !== token) return;
      existing.cancel?.();
      entries.delete(session);
    },

    /** Tras reinicio del motor (`page.reset`), descarta protecciones ya aceptadas que nunca arrancaron. */
    clearAccepted(): void {
      recentlyConfirmed.clear();
      for (const [session, entry] of [...entries]) {
        if (entry.expiresAt === null) continue;
        entry.cancel?.();
        entries.delete(session);
      }
    },

    /** `true` si la sesión sigue protegida frente a `reconcileActiveTurns()`. */
    isProtected(session: string): boolean {
      const existing = entries.get(session);
      if (!existing) return false;
      if (existing.expiresAt !== null && now() >= existing.expiresAt) {
        existing.cancel?.();
        entries.delete(session);
        return false;
      }
      return true;
    },

    dispose(): void {
      for (const entry of entries.values()) entry.cancel?.();
      entries.clear();
      confirmedTokens.clear();
      recentlyConfirmed.clear();
    },
  };
}

export type PendingStarts = ReturnType<typeof createPendingStarts>;
