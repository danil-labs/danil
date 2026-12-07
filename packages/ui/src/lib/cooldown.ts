/** Mínimo entre dos relecturas al volver a la ventana o a la pestaña. */
export const RETURN_COOLDOWN_MS = 30_000;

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
