import type { planOnboarding, PlanWorkspace } from "../../../../platform-client/src/plan-onboarding.ts";

export type PlanWelcomeApi = ReturnType<typeof planOnboarding>;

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
 * El nombre real de una organización Team comprada con nombre provisional. Si la ruta aún no existe, no se traba el
 * alta: la organización queda con su nombre provisional y `false` dice que no se pudo.
 */
export async function nameOrganization(api: PlanWelcomeApi, organizationId: string, name: string): Promise<boolean> {
  return (await api.renameOrganization(organizationId, name, keyFor(`rename:${organizationId}:${name}`))) !== null;
}

/** Los workspaces de la organización seleccionada; `null` si todavía no se pueden leer. */
export async function organizationWorkspaces(api: PlanWelcomeApi, signal?: AbortSignal): Promise<PlanWorkspace[] | null> {
  return api.workspaces(signal);
}

export async function createFirstWorkspace(api: PlanWelcomeApi, organizationId: string, name: string): Promise<PlanWorkspace> {
  return api.createWorkspace(name, keyFor(`workspace:${organizationId}:${name}`));
}
