import { createCooldown } from "../../../ui/src/lib/cooldown.ts";

/** Mínimo entre dos avisos de vuelta a los sockets: `visibilitychange`, `focus` y `online` llegan juntos. */
export const RELAY_RETURN_COOLDOWN_MS = 5_000;

type Relays = { kick(): void };
type Listen = Pick<EventTarget, "addEventListener" | "removeEventListener">;
export type ReturnTarget = Listen & { document: Listen & { visibilityState: DocumentVisibilityState } };
export type RelayReturnOptions = {
  /** Lo que la ventana hace en cada `focus` (releer una flota vacía, encender la activa); sin enfriamiento. */
  onFocus?: () => void;
  target?: ReturnTarget;
  cooldownMs?: number;
  now?: () => number;
};

/**
 * Los sockets de máquina al volver a la página (visible, `online` o `focus`): cada sesión reconecta ya,
 * sin la espera del backoff de una pestaña oculta (30–60 s), o prueba su socket con un ping que contesta
 * en 5 s. Los tres avisos comparten un enfriamiento. Devuelve cómo dejar de escuchar.
 */
export function watchRelayReturn(relays: Relays, { onFocus, target = window, cooldownMs = RELAY_RETURN_COOLDOWN_MS, now }: RelayReturnOptions = {}): () => void {
  const ready = createCooldown(cooldownMs, now);
  const back = () => {
    if (target.document.visibilityState !== "hidden" && ready()) relays.kick();
  };
  const focus = () => {
    onFocus?.();
    back();
  };
  target.addEventListener("focus", focus);
  target.addEventListener("online", back);
  target.document.addEventListener("visibilitychange", back);
  return () => {
    target.removeEventListener("focus", focus);
    target.removeEventListener("online", back);
    target.document.removeEventListener("visibilitychange", back);
  };
}
