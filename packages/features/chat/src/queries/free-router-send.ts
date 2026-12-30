import { freeRouterCode } from "../../../../session/src/free-router-code.ts";
import { type AskPass, passLate, waitForPass } from "../../../../session/src/free-router-wait.ts";
import { isFreeRouterModel } from "../../../../ui/src/lib/tasks/index.ts";

const errorKey = (error: unknown): string | null => {
  if (!error || typeof error !== "object") return null;
  const what = (error as { what?: unknown }).what;
  if (!what || typeof what !== "object") return null;
  const clave = (what as { clave?: unknown }).clave;
  return typeof clave === "string" ? clave : null;
};

/**
 * Sin pase (la VM acaba de encender con este mensaje, reposo o recarga) el motor rechaza el turno antes de lanzarlo:
 * se espera el pase —el mismo que ya se esté pidiendo— y se manda otra vez, una sola. `preparing` dice cuándo se espera.
 */
export async function sendWithFreeRouterRetry<T>(
  model: string | null | undefined,
  requestPass: AskPass | undefined,
  run: () => Promise<T>,
  preparing?: (waiting: boolean) => void,
): Promise<T> {
  if (!model || !isFreeRouterModel(model) || !requestPass) return run();
  try {
    return await run();
  } catch (error) {
    if (!freeRouterCode(error) && errorKey(error) !== "surfaces.free_off") throw error;
    try {
      const pass = await waitForPass(requestPass, () => preparing?.(true), true);
      if (pass === "late") throw passLate();
      if (pass === "none") throw error;
    } finally {
      preparing?.(false);
    }
    return run();
  }
}
