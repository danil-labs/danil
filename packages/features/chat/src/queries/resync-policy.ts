/** Mínimo entre dos reconciliaciones (y relecturas de agentes) al volver a la pestaña. */
export const RETURN_COOLDOWN_MS = 30_000;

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

/** El respaldo por sondeo solo corre con la pestaña a la vista. */
export const tabVisible = (doc: Pick<Document, "visibilityState"> | undefined = typeof document === "undefined" ? undefined : document): boolean =>
  doc === undefined || doc.visibilityState === "visible";

/** Deja pasar una llamada y calla las siguientes hasta que pasa `ms` (`focus` y `visibilitychange` llegan juntos). */
export function createCooldown(ms: number, now: () => number = Date.now) {
  let last = Number.NEGATIVE_INFINITY;
  return (): boolean => {
    const at = now();
    if (at - last < ms) return false;
    last = at;
    return true;
  };
}
