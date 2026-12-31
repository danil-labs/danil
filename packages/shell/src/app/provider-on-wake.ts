import { waitForPass, type PassStatus } from "../../../session/src/free-router-wait.ts";

type Resolved = { provider: string; model: string | null; effort: string | null } | { noAccount: true } | { passLate: true } | null;

/** Con el pase puesto, el motor tarda un momento en ofrecer el Router: cuántas veces y cada cuánto se le pregunta. */
const OFFER_READS = 5;
const OFFER_WAIT_MS = 1_000;

/**
 * Con qué sale la primera tarea cuando aún no hay una superficie utilizable a la vista. Enciende la VM (mandar es un
 * gesto) y pregunta a su motor. Un motor recién encendido no ofrece el Router IA gratis hasta tener el pase: quien lo
 * activó ve que se está preparando (`preparing`) y su mensaje sale al llegar; solo sin Router falta conectar una cuenta.
 */
export function createProviderOnWake(deps: {
  usable: () => boolean;
  confirmed: () => boolean;
  wake: () => Promise<unknown> | undefined;
  resolve: () => Promise<Resolved>;
  /** Pide el pase a la máquina donde va a correr la tarea, que puede no ser la activa. */
  requestFreeRouterPass: (machine: string | undefined, owned: () => void) => Promise<PassStatus>;
}): (machine?: string, preparing?: () => void) => Promise<Resolved> {
  const missing = (found: Resolved) => !!found && "noAccount" in found;
  return async (machine, preparing) => {
    // Si ya hay superficie utilizable (en vivo o cacheada por org+máquina), no retrasa el envío.
    if (deps.usable()) return null;
    let found: Resolved = { noAccount: true };
    if (!deps.confirmed()) {
      await deps.wake();
      found = await deps.resolve();
    }
    if (!missing(found)) return found;
    const pass = await waitForPass((owned) => deps.requestFreeRouterPass(machine, owned), preparing);
    if (pass === "none") return found;
    if (pass === "late") return { passLate: true };
    for (let read = 1; ; read++) {
      found = await deps.resolve();
      if (!missing(found)) return found;
      if (read >= OFFER_READS) return { passLate: true };
      await new Promise((resolve) => setTimeout(resolve, OFFER_WAIT_MS));
    }
  };
}
