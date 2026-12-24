import { freeRouterCode } from "../../../../session/src/free-router-code.ts";
import { isFreeRouterModel } from "../../../../ui/src/lib/tasks/index.ts";

const errorKey = (error: unknown): string | null => {
  if (!error || typeof error !== "object") return null;
  const what = (error as { what?: unknown }).what;
  if (!what || typeof what !== "object") return null;
  const clave = (what as { clave?: unknown }).clave;
  return typeof clave === "string" ? clave : null;
};

/**
 * Sin pase (la VM acaba de encender con este mensaje, reposo o recarga) el motor rechaza el turno antes de crear nada:
 * se espera el pase —el mismo que la ventana ya esté pidiendo— y se manda otra vez, una sola.
 */
export async function sendWithFreeRouterRetry<T>(
  model: string | null | undefined,
  targetMachine: string | undefined,
  ensureGrant: ((machine?: string) => Promise<boolean>) | undefined,
  run: () => Promise<T>,
): Promise<T> {
  if (!model || !isFreeRouterModel(model) || !ensureGrant) return run();
  try {
    return await run();
  } catch (error) {
    if (!freeRouterCode(error) && errorKey(error) !== "surfaces.free_off") throw error;
    if (!(await ensureGrant(targetMachine))) throw error;
    return run();
  }
}
