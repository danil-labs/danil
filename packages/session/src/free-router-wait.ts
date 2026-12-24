/**
 * La espera del pase del Router IA gratis antes de un envío, la misma en la ventana y en el teléfono. Un motor recién
 * encendido empieza sin pase; mientras llega se dice que se está preparando, nunca que falte conectar una cuenta.
 */

/**
 * Cómo quedó pedir el pase. `pending`: la persona tiene el Router, pero el pase no llegó todavía (red, límite o máquina).
 * `refused`: lo tiene, y la plataforma o el motor lo rechazaron; repetirlo no cambia nada. `unavailable`: no se supo.
 */
export type PassStatus = "accepted" | "pending" | "refused" | "unconsented" | "not_offered" | "unavailable";
/** Pide el pase; `owned` avisa en cuanto se sabe que la persona tiene el Router, antes de que el pase llegue. */
export type AskPass = (owned: () => void) => Promise<PassStatus>;

/** Cuánto tarda el motor, como mucho, en ofrecer el Router con el pase ya puesto. */
const OFFERED_MS = 10_000;

/**
 * Lo que se sabe del pase en cada destino, para la ventana y el teléfono. `has`: la persona tiene el Router.
 * `awaits`: solo falta que llegue el pase, así que se puede mandar y no falta conectar una cuenta. Con el pase puesto y
 * pasado ese momento deja de esperarse: si aun así no hay con qué trabajar, sí falta una cuenta.
 */
export function createPassLedger(changed: () => void) {
  const known = new Map<string, "awaiting" | "granted">();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const set = (key: string, next?: "awaiting" | "granted") => {
    clearTimeout(timers.get(key));
    timers.delete(key);
    if (known.get(key) === next) return;
    if (next) known.set(key, next);
    else known.delete(key);
    changed();
  };
  return {
    owned: (key: string) => { if (!known.has(key)) set(key, "awaiting"); },
    settle(key: string, status: PassStatus) {
      // Sin respuesta se conserva lo último que se supo.
      if (status === "unavailable") return;
      if (status !== "accepted") return set(key, status === "pending" ? "awaiting" : undefined);
      // Volver a mandar no alarga la espera que ya corre.
      if (known.get(key) === "granted" || timers.has(key)) return;
      set(key, "awaiting");
      const timer = setTimeout(() => set(key, "granted"), OFFERED_MS);
      (timer as unknown as { unref?: () => void }).unref?.();
      timers.set(key, timer);
    },
    /** La máquina se apagó: su motor nuevo empieza sin pase. */
    off: (key: string) => { if (known.has(key)) set(key, "awaiting"); },
    has: (key: string) => known.has(key),
    awaits: (key: string) => known.get(key) === "awaiting",
    granted: (key: string) => known.get(key) === "granted",
    clear() {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
      known.clear();
    },
  };
}

/** Hasta cuándo se espera el pase de quien tiene el Router, y cada cuánto se vuelve a pedir. */
const PASS_WAIT_MS = 60_000;
const PASS_RETRY_MS = 2_000;
/** Cuánto se espera en total para saber si lo tiene. */
const DOUBT_MS = 10_000;

const after = <T>(ms: number, value: T) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const done = new Promise<T>((resolve) => { timer = setTimeout(() => resolve(value), ms); });
  return { done, cancel: () => clearTimeout(timer) };
};

/**
 * `ready`: hay pase. `none`: aquí no hay pase que esperar. `late`: lo hay, pero no llegó a tiempo. `preparing` se llama
 * una vez, cuando se sabe que la persona tiene el Router: a los demás no se les habla de él. `chosen`: eligió un
 * modelo del Router, así que se le dice ya, pero la duda de si lo tiene conserva su tope.
 */
export async function waitForPass(ask: AskPass, preparing: () => void = () => {}, chosen = false): Promise<"ready" | "none" | "late"> {
  let has = false;
  let told = false;
  const tell = () => {
    if (!told) preparing();
    told = true;
  };
  const owned = () => {
    has = true;
    tell();
  };
  const limit = after(PASS_WAIT_MS, "late" as const);
  const doubt = after(DOUBT_MS, null);
  const end = Promise.race([limit.done, doubt.done.then(() => (has ? limit.done : ("none" as const)))]);
  if (chosen) tell();
  try {
    for (;;) {
      const status = await Promise.race([ask(owned).catch((): PassStatus => "unavailable"), end]);
      if (status === "accepted") return "ready";
      if (status === "late" || status === "none") return status;
      if (status === "refused" || status === "unconsented" || status === "not_offered") return "none";
      if (status === "pending") owned();
      const pause = after(PASS_RETRY_MS, null);
      const over = await Promise.race([pause.done, end]);
      pause.cancel();
      if (over) return over;
    }
  } finally {
    limit.cancel();
    doubt.cancel();
  }
}

/** El rechazo que se enseña si el pase no llegó: el mensaje se conserva para reintentarlo. */
export const passLate = () => ({ what: { clave: "surfaces.free_late" } });
