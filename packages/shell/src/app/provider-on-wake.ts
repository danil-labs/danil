type Resolved = { provider: string; model: string | null; effort: string | null } | { noAccount: true } | null;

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
  ensureFreeRouterGrant: () => Promise<boolean>;
}): () => Promise<Resolved> {
  return async () => {
    // Si ya hay superficie utilizable (en vivo o cacheada por org+máquina), no retrasa el envío.
    if (deps.usable()) return null;
    let found: Resolved = { noAccount: true };
    if (!deps.confirmed()) {
      await deps.wake();
      found = await deps.resolve();
    }
    if (!found || !("noAccount" in found) || !(await deps.ensureFreeRouterGrant())) return found;
    return deps.resolve();
  };
}
