import { createCooldown } from "../../../ui/src/lib/cooldown.ts";

/** Mínimo entre dos avisos de vuelta a los sockets: `visibilitychange`, `focus` y `online` llegan juntos. */
export const RELAY_RETURN_COOLDOWN_MS = 5_000;

type Relays = { kick(): void; pause(): void; close(): void };
type Listen = Pick<EventTarget, "addEventListener" | "removeEventListener">;
export type ReturnTarget = Listen & { document: Listen & { visibilityState: DocumentVisibilityState } };
export type RelayReturnOptions = {
  /** Lo que la ventana hace en cada `focus` (releer una flota vacía, encender la activa); sin enfriamiento. */
  onFocus?: () => void;
  /** La página volvió del bfcache: lo que la ventana relee al volver (el inventario). */
  onRestore?: () => void;
  target?: ReturnTarget;
  cooldownMs?: number;
  now?: () => number;
};

/**
 * Los sockets de máquina siguen a la página. Al volver (visible, `online` o `focus`) cada sesión reconecta ya,
 * sin la espera del backoff de una pestaña oculta (30–60 s), o prueba su socket con un ping que contesta en 5 s;
 * los tres avisos comparten un enfriamiento. Al entrar al bfcache (`pagehide` persistida) los suelta sin olvidar
 * las máquinas y al restaurarse (`pageshow` persistida) los reabre; descargar la página los cierra.
 * Devuelve cómo dejar de escuchar.
 */
export function watchRelayReturn(relays: Relays, { onFocus, onRestore, target = window, cooldownMs = RELAY_RETURN_COOLDOWN_MS, now }: RelayReturnOptions = {}): () => void {
  const ready = createCooldown(cooldownMs, now);
  const back = () => {
    if (target.document.visibilityState !== "hidden" && ready()) relays.kick();
  };
  const focus = () => {
    onFocus?.();
    back();
  };
  const hide = (event: Event) => ((event as PageTransitionEvent).persisted ? relays.pause() : relays.close());
  const show = (event: Event) => {
    if (!(event as PageTransitionEvent).persisted) return;
    relays.kick();
    onRestore?.();
  };
  const page = [["focus", focus], ["online", back], ["pagehide", hide], ["pageshow", show]] as const;
  for (const [name, listener] of page) target.addEventListener(name, listener);
  target.document.addEventListener("visibilitychange", back);
  return () => {
    for (const [name, listener] of page) target.removeEventListener(name, listener);
    target.document.removeEventListener("visibilitychange", back);
  };
}
