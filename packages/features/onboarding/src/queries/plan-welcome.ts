import { type planOnboarding, workspaceCreationNotYet } from "../../../../platform-client/src/plan-onboarding.ts";
import { isWorkosOrganizationId, type LastWorkspace, writeLastLoginOrg, writeLastWorkspace } from "../../../../session/src/last-workspace.ts";
import { welcomeFailure } from "../model/plan-welcome.ts";

export type PlanWelcomeApi = ReturnType<typeof planOnboarding>;
type PlanWorkspace = Awaited<ReturnType<PlanWelcomeApi["createWorkspace"]>>;

const KEYS = "danil.onboarding.plan_welcome.keys";
/** Reintentos silenciosos de una propagación (F8), encima de la paciencia de cada llamada (`edgeUntil`, 20 s). */
const PROPAGATION_ATTEMPTS = 3;
const PROPAGATION_FIRST_MS = 2_000;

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

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const timer = setTimeout(() => { signal.removeEventListener("abort", stop); resolve(); }, ms);
    const stop = () => { clearTimeout(timer); reject(signal.reason); };
    signal.addEventListener("abort", stop, { once: true });
  });
}

/** El fallo de un paso de la bienvenida, ya clasificado (`model/plan-welcome.ts`). */
export const classifyWelcomeFailure = (error: unknown) => welcomeFailure(error, workspaceCreationNotYet);

/**
 * Repite `call` mientras el fallo sea una propagación transitoria (F8), con espera creciente y un tope; cualquier otro
 * fallo, o el último transitorio, sube a la pantalla. Cortar `signal` (la pantalla se cerró) corta la espera.
 */
export async function untilPropagated<T>(call: () => Promise<T>, signal: AbortSignal): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try { return await call(); }
    catch (error) {
      if (signal.aborted || attempt >= PROPAGATION_ATTEMPTS || classifyWelcomeFailure(error) !== "transient") throw error;
      await pause(PROPAGATION_FIRST_MS * 2 ** (attempt - 1) * (0.75 + Math.random() / 2), signal);
    }
  }
}

/**
 * El nombre real de una organización Team comprada con nombre provisional. Si la ruta aún no existe, no se traba el
 * alta: la organización queda con su nombre provisional y `false` dice que no se pudo.
 */
export async function nameOrganization(api: PlanWelcomeApi, organizationId: string, name: string): Promise<boolean> {
  return (await api.renameOrganization(organizationId, name, keyFor(`rename:${organizationId}:${name}`))) !== null;
}

/** Los workspaces de la organización seleccionada; `null` si todavía no se pueden leer. */
export async function organizationWorkspaces(api: PlanWelcomeApi): Promise<PlanWorkspace[] | null> {
  return api.workspaces();
}

/**
 * Una sola lectura: `exists` es laxo (un ítem sin `org` cuenta, como siempre) y `target` solo el ítem cuyo `org` es
 * exactamente la organización: nunca se manda a la app un workspace que quizá es de otra. `null`: todavía no se puede saber.
 */
export async function inspectOrganizationWorkspace(api: PlanWelcomeApi, organizationId: string): Promise<{ exists: boolean; target: PlanWorkspace | null } | null> {
  const list = await organizationWorkspaces(api);
  if (!list) return null;
  return { exists: list.some(item => !item.org || item.org === organizationId), target: list.find(item => item.org === organizationId) ?? null };
}

/** El workspace exacto de la organización (`null`: ninguno; `undefined`: todavía no se puede saber). */
export async function findWorkspace(api: PlanWelcomeApi, organizationId: string): Promise<PlanWorkspace | null | undefined> {
  const seen = await inspectOrganizationWorkspace(api, organizationId);
  return seen ? seen.target : undefined;
}

/** Si la organización ya tiene workspace (`null`: todavía no se puede saber). */
export async function hasWorkspace(api: PlanWelcomeApi, organizationId: string): Promise<boolean | null> {
  const seen = await inspectOrganizationWorkspace(api, organizationId);
  return seen ? seen.exists : null;
}

export async function createFirstWorkspace(api: PlanWelcomeApi, organizationId: string, name: string): Promise<PlanWorkspace> {
  return api.createWorkspace(name, keyFor(`workspace:${organizationId}:${name}`));
}

/** El workspace que la app debe abrir al salir de la bienvenida; `null` mientras falte algo para pedirlo (p. ej. el id del motor). */
function welcomeTarget(organizationId: string, accountId: string | undefined, workspace: string | null | undefined): LastWorkspace | null {
  return isWorkosOrganizationId(organizationId) && workspace && accountId ? { workspace, org: organizationId, account: accountId } : null;
}

/**
 * A dónde entra la web al terminar: `/` con `workspace`, `org` y `account` (`requestedWorkspaceFromSearch`), para abrir la
 * organización recién pagada y no el último workspace recordado de otra. Sin el workspace conocido, `/` a secas.
 */
export function welcomeAppHref(app: string, origin: string, organizationId: string, accountId: string | undefined, workspace: string | null | undefined): string {
  const url = new URL(app, origin);
  const target = welcomeTarget(organizationId, accountId, workspace);
  if (target) for (const [key, value] of Object.entries(target)) url.searchParams.set(key, value);
  return url.href;
}

/** Deja recordada la organización pagada (y su workspace, si ya se conoce) antes de salir de la página en la web. */
export function rememberWelcomeDestination(organizationId: string, accountId: string | undefined, workspace: string | null | undefined, storage?: Parameters<typeof writeLastWorkspace>[1]): void {
  if (!isWorkosOrganizationId(organizationId)) return;
  writeLastLoginOrg(organizationId, storage);
  const target = welcomeTarget(organizationId, accountId, workspace);
  if (target) writeLastWorkspace(target, storage);
}
