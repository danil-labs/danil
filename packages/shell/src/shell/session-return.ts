import { getOwner, onCleanup } from "solid-js";
import { createCooldown, RETURN_COOLDOWN_MS } from "../../../ui/src/lib/cooldown.ts";

/** Foco y visibilidad del mismo regreso a la ventana comparten una lectura. */
export function coalesceSessionReturn(refresh: () => Promise<void>, schedule: (run: () => void, ms: number) => unknown = setTimeout) {
  let queued = false;
  return () => {
    if (queued) return;
    queued = true;
    schedule(() => {
      queued = false;
      void refresh();
    }, 50);
  };
}

/**
 * Relee al volver a la ventana (`focus`) o a la pestaña (`visibilitychange` visible), como mucho una vez cada
 * `RETURN_COOLDOWN_MS`: los dos avisos llegan juntos y cada regreso costaba dos lecturas. Con `now`, la lectura del
 * arranque sale ya (aunque la pestaña esté oculta) y gasta el primer turno. Suelta los oyentes con el dueño reactivo.
 */
export function onWindowReturn(run: () => void, options: { now?: boolean; cooldownMs?: number } = {}): void {
  const can = createCooldown(options.cooldownMs ?? RETURN_COOLDOWN_MS);
  if (options.now && can()) run();
  const back = () => { if (document.visibilityState === "visible" && can()) run(); };
  window.addEventListener("focus", back);
  document.addEventListener("visibilitychange", back);
  if (getOwner()) onCleanup(() => { window.removeEventListener("focus", back); document.removeEventListener("visibilitychange", back); });
}
