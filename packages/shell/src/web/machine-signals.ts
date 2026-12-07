/**
 * Cuánto ruido hace la ventana web cuando sus máquinas cambian (PR-3). Cada
 * aviso de aquí termina en lecturas al borde: `harness:machines` relee
 * `GET /v1/machines`, un `401` de ticket relee el inventario entero.
 */

/** Un `401` de ticket o del relay no relee el inventario más de una vez cada 30 s por contexto (P0-1). */
export const UNAUTHORIZED_REFRESH_COOLDOWN_MS = 30_000;
/** Tres `401` seguidos en un contexto sin un ticket bueno en medio: su sesión de máquina queda bloqueada (P0-1). */
export const UNAUTHORIZED_BLOCK_AFTER = 3;
/** Los avisos de cambio de máquinas se juntan: como mucho uno cada 10 s, y el último siempre sale (P1-3). */
export const MACHINES_NOTICE_COOLDOWN_MS = 10_000;

type Clock = { now?: () => number };

/**
 * Lleva la cuenta de `401` por contexto. `hit` dice si toca releer el inventario
 * ahora (fuera del enfriamiento) y si la sesión ya está bloqueada; `recovered`
 * (un ticket bueno) pone la racha a cero sin olvidar el enfriamiento.
 */
export function createUnauthorizedGuard({ now = Date.now, cooldownMs = UNAUTHORIZED_REFRESH_COOLDOWN_MS, blockAfter = UNAUTHORIZED_BLOCK_AFTER }: Clock & { cooldownMs?: number; blockAfter?: number } = {}) {
  const contexts = new Map<string, { streak: number; refreshedAt: number }>();
  const entry = (context: string | null | undefined) => {
    const key = context ?? "";
    let value = contexts.get(key);
    if (!value) contexts.set(key, value = { streak: 0, refreshedAt: -Infinity });
    return value;
  };
  return {
    hit(context: string | null | undefined): { refresh: boolean; blocked: boolean } {
      const value = entry(context);
      value.streak += 1;
      const at = now();
      const refresh = at - value.refreshedAt >= cooldownMs;
      if (refresh) value.refreshedAt = at;
      return { refresh, blocked: value.streak >= blockAfter };
    },
    recovered(context: string | null | undefined) {
      const value = contexts.get(context ?? "");
      if (value) value.streak = 0;
    },
  };
}

/** El fallo que bloquea la sesión de máquina tras los `401` seguidos: el relay deja de pedir tickets hasta «Reintentar» o hasta que la lista la vea en línea. */
export const UNAUTHORIZED_BLOCKED = { kind: "blocked", code: "machine_unreachable", detail: "unauthorized" } as const;

/**
 * `run` como mucho una vez cada `windowMs`. La primera llamada sale en la
 * microtarea (lo que llega en el mismo turno se junta); las que llegan dentro
 * de la ventana se juntan en una sola al cerrarla, así el último cambio siempre
 * se avisa.
 */
export function throttleNotice(run: () => void, { now = Date.now, windowMs = MACHINES_NOTICE_COOLDOWN_MS, later = (fn: () => void, ms: number) => setTimeout(fn, ms) as unknown as number, cancel = (id: number) => clearTimeout(id) }: Clock & { windowMs?: number; later?: (fn: () => void, ms: number) => number; cancel?: (id: number) => void } = {}) {
  let last = -Infinity;
  let pending = false;
  let timer: number | null = null;
  let stopped = false;
  const fire = () => {
    timer = null;
    pending = false;
    if (stopped) return;
    last = now();
    run();
  };
  return {
    schedule() {
      if (pending || stopped) return;
      pending = true;
      const wait = last + windowMs - now();
      if (wait <= 0) queueMicrotask(fire);
      else timer = later(fire, wait);
    },
    stop() {
      stopped = true;
      if (timer !== null) cancel(timer);
    },
  };
}

export type SliceChange = "workspaces" | "projects" | "sessions" | "attention" | "mentions";

/** Otra máquina cambió una porción: la ventana relee solo eso. */
export function slicesChanged(changes: readonly string[]) {
  if (changes.includes("workspaces")) window.dispatchEvent(new CustomEvent("harness:workspace-name"));
  window.dispatchEvent(new CustomEvent("harness:machine-slices", { detail: { changes } }));
  if (changes.includes("attention")) window.dispatchEvent(new CustomEvent("harness:service-resync"));
}

/**
 * Una máquina despertó: cada porción se relee una vez. `harness:workspace-name`
 * y `harness:service-resync` ya salen de `slicesChanged`; `harness:machines` lo
 * da el cambio de encendido (`onChange`) y la firma del inventario (E5). Antes
 * se emitían otra vez aquí y cada uno costaba su lectura doble (P1-4, A9).
 */
export const AWAKE_SLICES: readonly SliceChange[] = ["workspaces", "projects", "sessions", "attention", "mentions"];
export const onAwakeSignals = () => slicesChanged(AWAKE_SLICES);
