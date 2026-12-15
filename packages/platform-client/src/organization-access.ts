import { currentEdgeSession, edgeFetch } from "./client.ts";
import { EdgeError } from "./edge.ts";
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

export {
  allowsChannels,
  buildBridgeOrgContext,
  DANIL_CHANNEL_PLUGIN_IDS,
  formatOrganizationLabel,
  hasBusinessChannels,
  isDanilChannelPlugin,
  isPlanUpgradeRequired,
  ORG_SWITCHER_CAPABILITY,
  ORG_SWITCHER_OPEN_MESSAGE,
  PLAN_UPGRADE_REQUIRED_CODE,
  planDisplayName,
  type BridgeOrgContext,
  type HostOrgKind,
  type HostPlanKey,
  type OrganizationLabelInput,
  type OrganizationLabelTemplates,
  type PlanChannelAccess,
  type PlanEdition,
} from "./plan-rules.ts";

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
type ReadOptions = { send?: Send; now?: () => number; signal?: AbortSignal; sleep?: (ms: number, signal?: AbortSignal) => Promise<void> };

/** Reintentos ante un fallo pasajero (5xx, 429, red): tres, con espera creciente y jitter. */
const RETRIES = 3;
const BASE_DELAY_MS = 500;

/** Lo que se lee de una vez: un valor, o por qué no hay (`transient` se reintenta y nunca se guarda). */
type Outcome<T> = { kind: "ok"; value: T } | { kind: "absent" } | { kind: "transient" };

/** `edgeFetch` lanza: en Desk una ruta fuera de su lista llega con `code`; en la web una negativa del borde con `detail`. */
function thrown(error: unknown): Outcome<never> {
  const reason = error && typeof error === "object" ? ((error as { code?: unknown }).code ?? (error as { detail?: unknown }).detail) : undefined;
  return typeof reason === "string" && reason !== "unavailable" && reason !== "offline" ? { kind: "absent" } : { kind: "transient" };
}

const transientStatus = (status: number) => status === 429 || status >= 500;

const wait = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve) => {
  const timer = setTimeout(resolve, ms);
  signal?.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
});

/**
 * Una lectura por contexto (`X-Danil-Session`; en la web la capa de sesión exige su eco y el de su organización):
 * las llamadas simultáneas del mismo contexto comparten la petición, y una respuesta buena se reutiliza 30 s.
 * Sin contexto (`null`, Desk con su sesión) no se guarda nada: esa sesión cambia de organización sin cambiar de
 * clave, y la clave vacía cruzaría el plan de una organización con otra (P2-2). Un fallo nunca se guarda. Un fallo pasajero se reintenta con espera acotada; la petición se suelta cuando todos
 * los que esperan cancelaron (se desmontó o cambió de workspace).
 */
function shared<T>(path: string, parse: (body: unknown) => T | null) {
  const good = new Map<string, { value: T; until: number }>();
  const pending = new Map<string, { promise: Promise<T | null>; waiters: Set<object>; stop: AbortController }>();

  async function attempt(send: Send, context: string | null): Promise<Outcome<T>> {
    try {
      const reply = await send<unknown>("GET", path, undefined, undefined, context ?? undefined);
      if (reply.status === 200) {
        const value = parse(reply.body);
        return value === null ? { kind: "absent" } : { kind: "ok", value };
      }
      return transientStatus(reply.status) ? { kind: "transient" } : { kind: "absent" };
    } catch (error) {
      return thrown(error);
    }
  }

  async function load(context: string | null, options: Required<Pick<ReadOptions, "send" | "now" | "sleep">>, stop: AbortSignal) {
    for (let retry = 0; ; retry++) {
      const outcome = await attempt(options.send, context);
      if (outcome.kind === "ok") {
        if (context !== null) good.set(context, { value: outcome.value, until: options.now() + TTL_MS });
        return outcome.value;
      }
      if (outcome.kind === "absent" || retry >= RETRIES || stop.aborted) return null;
      const delay = BASE_DELAY_MS * 2 ** retry;
      await options.sleep(delay / 2 + Math.random() * delay, stop);
      if (stop.aborted) return null;
    }
  }

  const read = (context: string | null, options: ReadOptions = {}): Promise<T | null> => {
    const now = options.now ?? Date.now;
    const effective = context ?? currentEdgeSession();
    const key = effective ?? "";
    const hit = effective === null ? undefined : good.get(effective);
    if (hit && hit.until > now()) return Promise.resolve(hit.value);
    const signal = options.signal ?? null;
    if (signal?.aborted) return Promise.resolve(null);
    let entry = pending.get(key);
    if (!entry) {
      const stop = new AbortController();
      const promise = load(effective, { send: options.send ?? edgeFetch, now, sleep: options.sleep ?? wait }, stop.signal);
      const created = { promise, waiters: new Set<object>(), stop };
      entry = created;
      pending.set(key, created);
      void promise.finally(() => { if (pending.get(key) === created) pending.delete(key); });
    }
    const current = entry;
    // Una ficha por suscripción: dos lectores con la misma señal (o sin señal) no se cuentan como uno.
    const ticket = {};
    current.waiters.add(ticket);
    signal?.addEventListener("abort", () => {
      if (!current.waiters.delete(ticket) || current.waiters.size > 0) return;
      current.stop.abort();
      // Abandonada: el siguiente lector arranca una lectura nueva en vez de heredar esta.
      if (pending.get(key) === current) pending.delete(key);
    }, { once: true });
    return current.promise;
  };
  return {
    read,
    /** Lo guardado y vigente de ese contexto, sin pedir nada; `undefined` si no hay (y siempre sin contexto). */
    peek: (context: string | null, now: () => number = Date.now): T | undefined => {
      const effective = context ?? currentEdgeSession();
      const hit = effective === null ? undefined : good.get(effective);
      return hit && hit.until > now() ? hit.value : undefined;
    },
    clear: () => { good.clear(); for (const entry of pending.values()) entry.stop.abort(); pending.clear(); },
  };
}

const planAccess = shared("/v1/billing/organization", parsePlanAccess);

/**
 * El plan visible del contexto (`context`, el `X-Danil-Session` del workspace activo; `null` en Desk, que usa su
 * sesión). Con `org`, una respuesta de otra organización se descarta (`null`): nunca se pinta el plan de otra.
 */
export async function readPlanAccess(context: string | null, org?: string | null, options?: ReadOptions): Promise<PlanAccess | null> {
  const access = await planAccess.read(context, options);
  return access && org && access.organization_id !== org ? null : access;
}

/** Lo guardado para ese contexto (y esa organización, si se da), sin pedir nada: evita el parpadeo al volver. */
export function peekPlanAccess(context: string | null, org?: string | null, now: () => number = Date.now): PlanAccess | undefined {
  const access = planAccess.peek(context, now);
  return access && org && access.organization_id !== org ? undefined : access;
}

/** Olvida todo lo leído y suelta lo pendiente: al cambiar de sesión o de cuenta. */
export function clearPlanAccessCache() {
  planAccess.clear();
}

/** La lectura de saldo por contexto que comparte la ventana (`creditsBalanceReads` en la web); `null` sin ella. */
type BalanceSource = (context: string) => Promise<{ status: number; body?: unknown }>;
let balanceSource: BalanceSource | null = null;

/**
 * La web registra su lectura compartida del saldo (la del compositor, los menús y el tooltip): el aviso del plan pide
 * por ella y no abre otra `GET /v1/credits/balance` del mismo contexto. Sin registro (Desk) sigue `edgeFetch`.
 */
export function shareCreditsBalance(source: BalanceSource | null) {
  balanceSource = source;
}

/** Un rechazo HTTP del transporte de la ventana (`EdgeError`) vuelve como la respuesta que daría `edgeFetch`. */
const sharedBalanceSend = (source: BalanceSource): Send =>
  (async (method, path, body, key, context) => {
    if (!context) return edgeFetch(method, path, body, key, context);
    try {
      return await source(context);
    } catch (error) {
      if (error instanceof EdgeError) return { status: error.status, body: error.code ? { code: error.code } : null };
      throw error;
    }
  }) as Send;

/**
 * El saldo comprado e incluido de la misma organización que `access`; `null` si no responde o es de otra. En la web
 * se lee por la lectura de la ventana (la caché de la app, `creditsBalanceReads`); en Desk, una llamada con su sesión.
 */
export async function readCreditsSplit(access: PlanAccess, context: string | null, options?: ReadOptions): Promise<CreditsSplit | null> {
  const send = options?.send ?? (balanceSource ? sharedBalanceSend(balanceSource) : edgeFetch);
  if (options?.signal?.aborted) return null;
  try {
    const reply = await send<unknown>("GET", "/v1/credits/balance", undefined, undefined, context ?? undefined);
    return reply.status === 200 ? parseCreditsSplit(reply.body, access.organization_id) : null;
  } catch {
    return null;
  }
}
