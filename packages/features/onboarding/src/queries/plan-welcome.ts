import type { planOnboarding, PlanWorkspace } from "../../../../platform-client/src/plan-onboarding.ts";

export type PlanWelcomeApi = ReturnType<typeof planOnboarding>;

type Failure = { status?: unknown; code?: unknown };
const statusOf = (error: unknown) => typeof (error as Failure | null)?.status === "number" ? (error as { status: number }).status : undefined;

/** Regla 10: el borde todavía no tiene la ruta (404/501) o no responde (503, red): no es un error de la persona. */
export const notYetAvailable = (error: unknown) => {
  const status = statusOf(error);
  return status === undefined || [404, 501, 503].includes(status);
};

const KEYS = "danil.onboarding.plan_welcome.keys";

/** Una llave de idempotencia por acción, estable entre reintentos de la misma pantalla. */
function keyFor(action: string, storage: Pick<Storage, "getItem" | "setItem"> | null = safeSession()): string {
  try {
    const all = JSON.parse(storage?.getItem(KEYS) ?? "{}") as Record<string, string>;
    if (typeof all[action] === "string") return all[action];
    all[action] = crypto.randomUUID();
    storage?.setItem(KEYS, JSON.stringify(all));
    return all[action];
  } catch { return crypto.randomUUID(); }
}

function safeSession(): Storage | null {
  try { return typeof sessionStorage === "undefined" ? null : sessionStorage; } catch { return null; }
}

/**
 * El nombre real de una organización Team comprada con nombre provisional. Si la ruta aún no existe (404/501/503),
 * no se traba el alta: la organización queda con su nombre provisional y `false` dice que no se pudo.
 */
export async function nameOrganization(api: PlanWelcomeApi, organizationId: string, name: string): Promise<boolean> {
  try {
    await api.renameOrganization(organizationId, name, keyFor(`rename:${organizationId}:${name}`));
    return true;
  } catch (error) {
    if (notYetAvailable(error)) return false;
    throw error;
  }
}

/** Los workspaces de la organización seleccionada; `null` si todavía no se pueden leer. */
export async function organizationWorkspaces(api: PlanWelcomeApi, signal?: AbortSignal): Promise<PlanWorkspace[] | null> {
  try { return await api.workspaces(signal); }
  catch (error) { if (notYetAvailable(error) || statusOf(error) === 403) return null; throw error; }
}

export async function createFirstWorkspace(api: PlanWelcomeApi, organizationId: string, name: string): Promise<PlanWorkspace> {
  return api.createWorkspace(name, keyFor(`workspace:${organizationId}:${name}`));
}
