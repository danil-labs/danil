type Resolved = { provider: string; model: string | null; effort: string | null } | { noAccount: true } | null;

/** Tope de esa espera: sin pase a tiempo se dice lo de siempre, conectar una cuenta. */
const PASS_WAIT_MS = 5_000;

/**
 * Con qué sale la primera tarea cuando aún no hay una superficie utilizable a la vista. Enciende la VM (mandar es un
 * gesto) y pregunta a su motor. Un motor recién encendido no ofrece el Router IA gratis hasta tener el pase: antes de
 * decir «conecta una cuenta» se espera ese pase y se pregunta otra vez, una sola.
 */
export function createProviderOnWake(deps: {
  usable: () => boolean;
  confirmed: () => boolean;
  wake: () => Promise<void> | undefined;
  resolve: () => Promise<Resolved>;
  ensureFreeRouterGrant: (machine?: string) => Promise<boolean>;
}): (machine?: string) => Promise<Resolved> {
  // El pase se pide a la máquina donde va a correr la tarea, que puede no ser la activa.
  const passFor = async (machine?: string) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), PASS_WAIT_MS); });
    return Promise.race([deps.ensureFreeRouterGrant(machine), late]).finally(() => clearTimeout(timer));
  };
  return async (machine) => {
    // Si ya hay superficie utilizable (en vivo o cacheada por org+máquina), no retrasa el envío.
    if (deps.usable()) return null;
    let found: Resolved = { noAccount: true };
    if (!deps.confirmed()) {
      await deps.wake();
      found = await deps.resolve();
    }
    if (!found || !("noAccount" in found) || !(await passFor(machine))) return found;
    return deps.resolve();
  };
}
