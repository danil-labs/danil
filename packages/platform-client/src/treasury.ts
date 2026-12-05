import type { edgeTransport } from "./edge.ts";
import { z } from "zod";
import { edgeFetch, edgeUntil, type Patience } from "./client.ts";
import type {
  Balance, Catalog, Checkout, CheckoutStatusActive, CheckoutStatusNotActive, OrganizationBilling, PortalSession, Purchase, TransactionPage,
} from "./generated/billing.ts";
import type { GroupReply } from "./treasury-config.ts";
import { withIdempotencyKey } from "./idempotency.ts";

/**
 * Las respuestas del dominio salen del OpenAPI de billing-v2 vendorizado (`contract/billing-v2/`, R2 y R7). Los
 * esquemas zod de abajo siguen validando en tiempo de ejecución lo que el front lee; `Fits` comprueba al compilar
 * que cada campo que leen está en el contrato con un tipo compatible. `price_pending` del plan y `edition` de la
 * organización no están en el contrato (hallazgo para danil-contracts): se leen opcionales, como antes. Lo que la
 * página de planes solo muestra (`seats_included`, `included_credits`, `resource_spec.ram_mib`) se lee con `catch`: un
 * valor raro lo oculta de la tarjeta y nunca tumba el catálogo (R10).
 */

/** La ruta del saldo de Treasury en el borde. */
export const CREDITS_BALANCE_PATH = "/v1/credits/balance";

/** Lee el saldo de Treasury por el transporte de Desk. */
export const readCreditsBalance = (patience?: Patience, transport?: Parameters<typeof edgeUntil>[4]) => edgeUntil("GET", CREDITS_BALANCE_PATH, undefined, patience, transport);

/** El campo que se lee cabe en el del contrato: existe (o el contrato admite campos aditivos) y los tipos se cruzan. */
type Fits<R, C> = [R] extends [readonly (infer RI)[]] ? ([NonNullable<C>] extends [readonly (infer CI)[]] ? Fits<RI, CI> : false)
  : [NonNullable<R>] extends [object] ? ([NonNullable<C>] extends [object]
    ? ({ [K in keyof NonNullable<R>]-?: [NonNullable<NonNullable<R>[K]>] extends [never] ? true : K extends keyof NonNullable<C> ? Fits<NonNullable<R>[K], NonNullable<C>[K]> : false }[keyof NonNullable<R>]) extends true ? true : false
    : false)
  : [Extract<R, C> | Extract<C, R>] extends [never] ? false : true;
/** El esquema tal cual; no compila si lo que valida no cabe en la respuesta `C` del contrato. */
const fits = <C>() => <S extends z.ZodType>(schema: S & (Fits<z.infer<S>, C> extends true ? unknown : { "no cabe en el contrato": C })) => schema;
type Transport = { call(path: string, init?: RequestInit): Promise<Response>; mutation(path: string, init?: RequestInit): Promise<Response> };
const money = z.object({ currency: z.literal("MXN"), amount_micro: z.string().regex(/^-?(0|[1-9]\d{0,18})$/) });
const checkout = fits<Checkout>()(z.object({ checkout_id: z.string(), state: z.enum(["creating", "open", "completed", "expired", "canceled"]), url: z.string().url().nullable() }));
const checkoutStatusBase = { checkout_id: z.string(), url: z.string().url().nullable(), expires_at: z.string().nullable() };
const checkoutStatus = z.union([
  fits<CheckoutStatusActive>()(z.object({ ...checkoutStatusBase, kind: z.literal("plan"), state: z.literal("active"), terminal: z.literal(true), organization_id: z.string().regex(/^org_[A-Za-z0-9]{1,64}$/) })),
  fits<CheckoutStatusNotActive>()(z.object({ ...checkoutStatusBase, kind: z.enum(["plan", "credits"]), state: z.enum(["pending", "paid", "canceled", "expired", "error"]), terminal: z.boolean(), organization_id: z.never().optional() })),
]);
const organization = fits<OrganizationBilling>()(z.object({ organization_id: z.string(), plan_key: z.string(), edition: z.string().nullish(), state: z.string(), payer: z.object({ is_you: z.boolean() }) }));
const catalog = fits<Catalog>()(z.object({ catalog_version: z.number().int(), plans: z.array(z.object({ plan_key: z.string(), sellable: z.boolean(), price: money.nullable(), price_pending: z.boolean().optional(), seats_included: z.number().int().nonnegative().optional().catch(undefined), included_credits: money.nullish().catch(null), resource_spec: z.object({ ram_mib: z.number().nonnegative().optional().catch(undefined) }).optional().catch(undefined), display_variants: z.array(z.object({ variant: z.string(), plan_key: z.string(), edition: z.string(), display_name: z.string() })).optional() })), credit_packs: z.array(z.object({ pack_id: z.string(), sellable: z.boolean(), credits: money })) }));
const balance = fits<Balance>()(z.object({ organization_id: z.string(), available: money, included: money, gift: money, purchased: money }));
const page = fits<TransactionPage>()(z.object({ items: z.array(z.record(z.string(), z.unknown())), next_cursor: z.string().nullable() }));
const purchase = fits<Purchase>()(z.object({ purchase_id: z.string(), state: z.enum(["creating", "open", "paid", "failed", "expired"]), url: z.string().url().nullable() }));
const portal = fits<PortalSession>()(z.object({ url: z.string().url() }));

export class PromotionCodeFormatError extends Error {
  constructor() { super("promotion_code_invalid"); }
}

function promotionCode(code: string | undefined) {
  if (code !== undefined && (code.length === 0 || code.length > 64 || /[^A-Za-z0-9_-]/.test(code))) {
    throw new PromotionCodeFormatError();
  }
  return code;
}

export function billingV2(transport: Transport, organizationId: string | null) {
  const read = async <T>(path: string, schema: z.ZodType<T>, signal?: AbortSignal) => schema.parse(await (await transport.call(path, { signal: signal ?? AbortSignal.timeout(15000) })).json());
  const write = async <T>(path: string, body: unknown, key: string, schema: z.ZodType<T>) => schema.parse(await (await transport.mutation(path, {
    signal: AbortSignal.timeout(15000), headers: withIdempotencyKey({ "Content-Type": "application/json" }, key), body: body === undefined ? undefined : JSON.stringify(body),
  })).json());
  const pagePath = (path: string, cursor?: string) => cursor ? `${path}?${new URLSearchParams({ cursor })}` : path;
  return {
    catalog: () => read("billing/catalog", catalog),
    async organization(signal?: AbortSignal) {
      const result = await read("billing/organization", organization, signal);
      if (result.organization_id !== organizationId) throw new Error("billing_organization_mismatch");
      return result;
    },
    async balance() {
      const result = await read("credits/balance", balance);
      if (!organizationId || availableDanilCredits(result, organizationId) === null) throw new Error("billing_organization_mismatch");
      return result;
    },
    transactions: (cursor?: string) => read(pagePath("credits/transactions", cursor), page),
    checkout: async (plan_key: "pro" | "team", catalog_version: number, key: string, variant?: string, promotion_code?: string) => write("billing/checkout-sessions", { plan_key, variant, promotion_code: promotionCode(promotion_code), catalog_version, intent: "upgrade" }, key, checkout),
    /**
     * D-P15 (`intent: "new_organization"`). Sin `name`, treasury reserva la organización con su nombre provisional y
     * la persona la nombra después de pagar (`POST /v1/identity/organizations/{org}/name`).
     */
    async createOrganization(plan_key: "pro" | "team", catalog_version: number, name: string | undefined, key: string, variant?: string, promotion_code?: string) {
      let organization_name: string | undefined;
      if (name !== undefined) {
        if (/[\u0000-\u001f\u007f-\u009f<>]/u.test(name)) throw new Error("invalid_organization_name");
        organization_name = name.normalize("NFC").trim();
        if ([...organization_name].length < 1 || [...organization_name].length > 80) throw new Error("invalid_organization_name");
      }
      return write("billing/checkout-sessions", { plan_key, variant, promotion_code: promotionCode(promotion_code), catalog_version, intent: "new_organization", organization_name }, key, checkout);
    },
    async checkoutStatus(id: string, signal?: AbortSignal) {
      const status = await read(`billing/checkout-sessions/${encodeURIComponent(id)}`, checkoutStatus, signal);
      if (status.checkout_id !== id) throw new Error("checkout_id_mismatch");
      return status;
    },
    purchase: (pack_id: string, catalog_version: number, key: string) => write("credits/purchases", { pack_id, catalog_version }, key, purchase),
    async purchaseStatus(id: string, signal: AbortSignal) {
      const status = await read(`credits/purchases/${encodeURIComponent(id)}`, purchase, signal);
      if (status.purchase_id !== id) throw new Error("purchase_id_mismatch");
      return status;
    },
    portal: (key: string) => write("billing/portal-sessions", undefined, key, portal),
  };
}

/** Proyección del saldo de Treasury para la organización del workspace activo. */
export function availableDanilCredits(value: unknown, organizationId: string): number | null {
  if (!value || typeof value !== "object") return null;
  const { organization_id, available } = value as { organization_id?: unknown; available?: unknown };
  if (organization_id !== organizationId || !available || typeof available !== "object") return null;
  const { currency, amount_micro } = available as { currency?: unknown; amount_micro?: unknown };
  if (currency !== "MXN" || typeof amount_micro !== "string" || !/^(0|[1-9][0-9]{0,18})$/.test(amount_micro)) return null;
  if (BigInt(amount_micro) > 9223372036854775807n) return null;
  return Number(amount_micro) / 1_000_000;
}

/**
 * El compositor, los menús, el tooltip y el aviso del plan comparten la lectura 30 s por contexto, sin sondeo; ningún
 * saldo sin eco alimenta un grupo. Solo se guarda una respuesta 2xx: un 4xx/5xx o un fallo se vuelve a pedir.
 */
export function scopedCreditsRead(transport: ReturnType<typeof edgeTransport>, now: () => number = Date.now, orgOf?: (context: string) => string | null) {
  const reads = new Map<string, { promise: Promise<GroupReply>; until: number }>();
  return {
    clear: () => reads.clear(),
    read(context: string): Promise<GroupReply> {
      const existing = reads.get(context);
      if (existing && existing.until > now()) return existing.promise;
      const pending = (async () => {
        const response = await transport.call("credits/balance", { headers: { "X-Danil-Session": context } });
        if (response.ok && (response.headers.get("X-Danil-Session-Applied") !== context || (orgOf && (!orgOf(context) || response.headers.get("X-Danil-Session-Applied-Org") !== orgOf(context))))) throw { detail: "session_echo_mismatch" };
        return { status: response.status, body: await response.json() };
      })();
      reads.set(context, { promise: pending, until: now() + 30_000 });
      const forget = () => { if (reads.get(context)?.promise === pending) reads.delete(context); };
      void pending.then((reply) => { if (reply.status < 200 || reply.status >= 300) forget(); }, forget);
      return pending;
    },
  };
}

/**
 * El plan de la organización activa (`GET /v1/billing/organization`, `plan_key`), con una sola llamada: para
 * elegir qué mensaje se muestra, no para decidir permisos (R15). `null` si no responde o no se entiende.
 */
export async function fetchActivePlanKey(transport = edgeFetch): Promise<string | null> {
  try {
    const reply = await transport<unknown>("GET", "/v1/billing/organization");
    const plan = reply.status === 200 ? (reply.body as { plan_key?: unknown } | null)?.plan_key : undefined;
    return typeof plan === "string" && plan ? plan : null;
  } catch {
    return null;
  }
}
