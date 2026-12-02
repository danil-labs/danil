import { isFreeRouterModel } from "../../../../ui/src/lib/tasks/index.ts";

const errorCode = (error: unknown): string => {
  if (typeof error === "string") return error;
  if (!error || typeof error !== "object") return "";
  const record = error as { detail?: unknown; code?: unknown };
  if (typeof record.detail === "string") return record.detail;
  if (typeof record.code === "string") return record.code;
  return "";
};

const errorKey = (error: unknown): string | null => {
  if (!error || typeof error !== "object") return null;
  const what = (error as { what?: unknown }).what;
  if (!what || typeof what !== "object") return null;
  const clave = (what as { clave?: unknown }).clave;
  return typeof clave === "string" ? clave : null;
};

/** Si el pase temporal del Router caducó (p. ej. tras reposo o recarga), rehidrata una vez y reintenta el envío. */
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
    const code = errorCode(error);
    if (!code.startsWith("free_router.") && errorKey(error) !== "surfaces.free_off") throw error;
    if (!(await ensureGrant(targetMachine))) throw error;
    return run();
  }
}
