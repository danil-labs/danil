import { edgeFetch } from "./client.ts";
import type { Balance, OrganizationBilling } from "./generated/billing.ts";

/**
 * Qué plan ve la persona en la organización activa (`GET /v1/billing/organization`), para elegir qué se
 * enseña: el recorrido de bienvenida, las entradas de canales del riel y el aviso junto al composer. Nunca
 * decide permisos (R15): treasury y el borde autorizan; ocultar un botón no concede ni quita nada.
 *
 * Regla 10: un campo que no viene o no se entiende queda en `null` y la UI se queda en lo seguro (sin
 * canales, sin aviso, sin acciones de cobro). Una respuesta que no es 200 se lee como «no se sabe».
 */
export type PlanAccess = Pick<OrganizationBilling, "organization_id" | "plan_key" | "state"> & {
  /** Rev. 13: Business es Team con `edition = "business"`, nunca otro plan. `null` sin edición o si no viene. */
  edition: string | null;
  /** `payer.is_you`: quien paga es quien puede reactivar. `null` si no viene. */
  payer: boolean | null;
};

/** El saldo partido entre comprado e incluido (`GET /v1/credits/balance`), en MXN; cada parte `null` si no viene. */
export type CreditsSplit = { organization_id: Balance["organization_id"]; purchased: number | null; included: number | null };

const PLANS: readonly PlanAccess["plan_key"][] = ["free", "pro", "team", "enterprise"];
const STATES: readonly PlanAccess["state"][] = ["none", "pending_checkout", "incomplete", "active", "canceled_pending", "suspended", "terminated"];
const MICRO = /^(0|[1-9][0-9]{0,18})$/;
const TTL_MS = 30_000;
/** Cuánto después de salir una petición otra clave todavía se suma a ella. */
const JOIN_MS = 100;

const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null);

export function parsePlanAccess(body: unknown): PlanAccess | null {
  if (!body || typeof body !== "object") return null;
  const raw = body as Record<string, unknown>;
  const organization_id = text(raw.organization_id);
  const plan_key = PLANS.find((known) => known === raw.plan_key);
  const state = STATES.find((known) => known === raw.state);
  if (!organization_id || !plan_key || !state) return null;
  const payer = (raw.payer as { is_you?: unknown } | null | undefined)?.is_you;
  return { organization_id, plan_key, state, edition: text(raw.edition), payer: typeof payer === "boolean" ? payer : null };
}

/** Mensajería y canales: solo Business (Team con edición Business) y Enterprise. Sin dato, no (fail-closed). */
export function hasBusinessChannels(access: PlanAccess | null): boolean {
  if (!access) return false;
  return access.plan_key === "enterprise" || (access.plan_key === "team" && access.edition === "business");
}

function mxn(value: unknown): number | null {
  const money = value as { currency?: unknown; amount_micro?: unknown } | null | undefined;
  if (money?.currency !== "MXN" || typeof money.amount_micro !== "string" || !MICRO.test(money.amount_micro)) return null;
  return Number(money.amount_micro) / 1_000_000;
}

export function parseCreditsSplit(body: unknown, organizationId: string): CreditsSplit | null {
  if (!body || typeof body !== "object") return null;
  const raw = body as Record<string, unknown>;
  if (raw.organization_id !== organizationId) return null;
  return { organization_id: organizationId, purchased: mxn(raw.purchased), included: mxn(raw.included) };
}

type Send = typeof edgeFetch;

/**
 * Una lectura compartida: lo que piden a la vez el riel, la bienvenida y el composer al abrir o cambiar de
 * workspace (cada uno con su propia clave) sale en **una** petición, porque `edgeFetch` lee siempre el contexto
 * activo. Solo se comparte una petición que salió hace menos de `JOIN_MS` (el mismo arranque o el mismo cambio):
 * una que salió antes de que la persona cambiara de workspace puede ser del contexto anterior. Después, cada clave
 * reutiliza su respuesta 30 s. Lo que falla no se guarda: la próxima vez se relee.
 */
function shared<T>(load: (send: Send) => Promise<T | null>) {
  const reads = new Map<string, { promise: Promise<T | null>; until: number }>();
  let inflight: { promise: Promise<T | null>; at: number } | null = null;
  return (scope = "", send: Send = edgeFetch, now: () => number = Date.now): Promise<T | null> => {
    const existing = reads.get(scope);
    if (existing && existing.until > now()) return existing.promise;
    if (!inflight || now() - inflight.at > JOIN_MS) {
      const current = { promise: load(send).catch(() => null), at: now() };
      inflight = current;
      void current.promise.finally(() => { if (inflight === current) inflight = null; });
    }
    const promise = inflight.promise;
    reads.set(scope, { promise, until: now() + TTL_MS });
    void promise.then((value) => { if (value === null && reads.get(scope)?.promise === promise) reads.delete(scope); });
    return promise;
  };
}

export const readPlanAccess = shared(async (send) => {
  const reply = await send<unknown>("GET", "/v1/billing/organization");
  return reply.status === 200 ? parsePlanAccess(reply.body) : null;
});

const balance = shared(async (send) => {
  const reply = await send<unknown>("GET", "/v1/credits/balance");
  return reply.status === 200 ? reply.body : null;
});

/** El saldo comprado e incluido de la misma organización que `access`; `null` si no responde o es de otra. */
export async function readCreditsSplit(access: PlanAccess, scope = "", send: Send = edgeFetch): Promise<CreditsSplit | null> {
  return parseCreditsSplit(await balance(scope, send), access.organization_id);
}
