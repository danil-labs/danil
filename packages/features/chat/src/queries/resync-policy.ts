export { createCooldown, RETURN_COOLDOWN_MS } from "../../../../ui/src/lib/cooldown.ts";

type MachineLike = { local?: boolean; on?: boolean; features?: readonly string[] };

/**
 * Con el índice de estado ligero (`light_state_v1`) los turnos vivos se reconcilian por eventos. En Web no hay
 * máquina `local`: cuentan las máquinas conectadas.
 */
export function eventDrivenTurns(machines: readonly MachineLike[]): boolean {
  // `list_active_turns` se lee en todas las máquinas conectadas: basta una sin el índice para necesitar el sondeo.
  const relevant = machines.filter((m) => m.local || m.on);
  return relevant.length > 0 && relevant.every((m) => m.features?.includes("light_state_v1") === true);
}

/** Con turnos en marcha y sin sondeo, cada cuánto se comprueba que sigan: un cierre cuyo aviso se perdió no se queda «pensando». */
export const LIVE_CHECK_MS = 30_000;

/** `focus` y `visibilitychange` llegan juntos: una relectura de la tarea abierta por regreso. */
export const REREAD_COOLDOWN_MS = 2_000;

const ACCEPTED = "accepted";
const ACCEPTED_GRACE_MS = 15_000;
/** Un envío que el motor ya aceptó y todavía no anuncia su turno. */
export const acceptedStart = () => Symbol(ACCEPTED);

/**
 * Qué arranques protegen a su tarea de darse por terminada porque ninguna máquina la nombra. El que va en camino, lo que
 * tarde; el aceptado, un rato desde la primera lectura que no lo trae: una máquina lenta aún no lo registra.
 */
export function createStartGuard(starts: ReadonlyMap<string, symbol>) {
  const missing = new Map<symbol, number>();
  return (id: string): boolean => {
    const start = starts.get(id);
    if (!start) return false;
    if (start.description !== ACCEPTED) return true;
    const now = Date.now(), live = new Set(starts.values());
    for (const other of missing.keys()) if (!live.has(other)) missing.delete(other);
    if (!missing.has(start)) missing.set(start, now);
    return now - missing.get(start)! < ACCEPTED_GRACE_MS;
  };
}

/** El respaldo por sondeo solo corre con la pestaña a la vista. */
export const tabVisible = (doc: Pick<Document, "visibilityState"> | undefined = typeof document === "undefined" ? undefined : document): boolean =>
  doc === undefined || doc.visibilityState === "visible";

/**
 * Una llamada en vuelo y, como mucho, una más al terminar si llegaron otras mientras tanto: una ráfaga de avisos
 * relee una vez y la última petición nunca se pierde. Un fallo no corta la cadena.
 */
export function coalesce(run: () => Promise<unknown> | unknown): () => Promise<void> {
  let current: Promise<void> | null = null;
  let trailing: Promise<void> | null = null;
  const start = (): Promise<void> => {
    const running: Promise<void> = (async () => { try { await run(); } catch { /* lo cuenta quien corre */ } })()
      .finally(() => { if (current === running) current = null; });
    current = running;
    return running;
  };
  return () => {
    if (!current) return start();
    trailing ??= current.then(() => { trailing = null; return current ?? start(); });
    return trailing;
  };
}
