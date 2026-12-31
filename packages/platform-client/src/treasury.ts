import type { edgeTransport } from "./edge.ts";
import * as s from "./schema.ts";
import { edgeUntil, type Patience } from "./client.ts";
import type {
  Balance, Catalog, Checkout, CheckoutStatusActive, CheckoutStatusNotActive, OrganizationBilling, PaymentLink, PortalSession, Purchase, TransactionPage,
} from "./generated/billing.ts";
import type { GroupReply } from "./treasury-config.ts";
import { withIdempotencyKey } from "./idempotency.ts";
import { fetchReply, type QueryClient, queryKeys, STALE_MS } from "./queries.ts";

/**
 * Las respuestas del dominio salen del OpenAPI de billing-v2 vendorizado (`contract/billing-v2/`, R2 y R7). Los
 * esquemas tipados de abajo siguen validando en tiempo de ejecución lo que el front lee; `Fits` comprueba al compilar
 * que cada campo que leen está en el contrato con un tipo compatible. `price_pending` del plan y `edition` de la
 * organización no están en el contrato (hallazgo para danil-contracts): se leen opcionales, como antes. `cancel_at` y
 * `payment_method_required` de la organización son aditivos y opcionales: sin ellos la página cae a la renovación. Lo que la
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
const fits = <C>() => <S extends s.Schema<unknown>>(schema: S & (Fits<s.Infer<S>, C> extends true ? unknown : { "no cabe en el contrato": C })) => schema;
type Transport = { call(path: string, init?: RequestInit): Promise<Response>; mutation(path: string, init?: RequestInit): Promise<Response> };
const money = s.object({ currency: s.literal("MXN"), amount_micro: s.string({ regex: /^-?(0|[1-9]\d{0,18})$/ }) });
const checkout = fits<Checkout>()(s.object({ checkout_id: s.string(), state: s.enumOf(["creating", "open", "completed", "expired", "canceled"]), url: s.nullable(s.string({ url: true })) }));
const checkoutStatusBase = { checkout_id: s.string(), url: s.nullable(s.string({ url: true })), expires_at: s.nullable(s.string()) };
const checkoutStatus = s.union(
  fits<CheckoutStatusActive>()(s.object({ ...checkoutStatusBase, kind: s.literal("plan"), state: s.literal("active"), terminal: s.literal(true), organization_id: s.string({ regex: /^org_[A-Za-z0-9]{1,64}$/ }) })),
  fits<CheckoutStatusNotActive>()(s.object({ ...checkoutStatusBase, kind: s.enumOf(["plan", "credits"]), state: s.enumOf(["pending", "paid", "canceled", "expired", "error"]), terminal: s.boolean(), organization_id: s.optional(s.never()) })),
);
/** Lo que la línea de estado del plan lee (fechas y motivo) se lee con `catch`: un valor raro la oculta, no tumba la página. */
const when = s.catchFallback(s.nullish(s.string()), null);
const flag = s.catchFallback(s.optional(s.boolean()), undefined);
/** Quien no administra el cobro recibe solo `organization_id`, `state`, `plan_key` y `edition`: sin `payer` no hay a quién ofrecerle pagar. */
const organization = fits<OrganizationBilling>()(s.object({ organization_id: s.string(), plan_key: s.string(), edition: s.nullish(s.string()), state: s.string(), payer: s.optional(s.object({ is_you: s.boolean() })),
  suspension_reason: when, current_period_end: when, cancel_at_period_end: flag, cancel_at: when, payment_method_required: flag }));
const catalog = fits<Catalog>()(s.object({ catalog_version: s.number({ int: true }), plans: s.array(s.object({ plan_key: s.string(), sellable: s.boolean(), price: s.nullable(money), price_pending: s.optional(s.boolean()), seats_included: s.catchFallback(s.optional(s.number({ int: true, nonnegative: true })), undefined), included_credits: s.catchFallback(s.nullish(money), null), resource_spec: s.catchFallback(s.optional(s.object({ ram_mib: s.catchFallback(s.optional(s.number({ nonnegative: true })), undefined) })), undefined), display_variants: s.optional(s.array(s.object({ variant: s.string(), plan_key: s.string(), edition: s.string(), display_name: s.string() }))) })), credit_packs: s.array(s.object({ pack_id: s.string(), sellable: s.boolean(), credits: money })) }));
const balance = fits<Balance>()(s.object({ organization_id: s.string(), balance: s.optional(money), available: money, included: money, gift: money, purchased: money }));
const page = fits<TransactionPage>()(s.object({ items: s.array(s.record(s.unknown())), next_cursor: s.nullable(s.string()) }));
const purchase = fits<Purchase>()(s.object({ purchase_id: s.string(), state: s.enumOf(["creating", "open", "paid", "failed", "expired"]), url: s.nullable(s.string({ url: true })) }));
const portal = fits<PortalSession>()(s.object({ url: s.string({ url: true }) }));
/** Un link de pago (`plnk_*`): el plan y el precio los fija treasury; aquí solo se muestran. */
const paymentLink = fits<PaymentLink>()(s.object({ payment_link_id: s.string(), organization_id: s.string(), plan_key: s.enumOf(["pro", "team"]), price: money, state: s.enumOf(["open", "processing", "paid", "expired", "revoked"]), expires_at: s.string() }));

/**
 * Un código de Enterprise (`DANIL-XXXX-XXXX`) con su convenio. Solo se acepta lo que la página sabe explicar: que
 * termina en su fecha y que aquí no se paga nada. Otro valor es un fallo, no una promesa a medias.
 */
const agreementTerms = s.object({
  plan_key: s.literal("enterprise"), members: s.number({ int: true, nonnegative: true }), monthly_credits_micro: s.string({ regex: /^\d{1,18}$/ }),
  machine: s.object({ count: s.number({ int: true, nonnegative: true }), ram_mib: s.number({ int: true, nonnegative: true }), disk_gib: s.number({ int: true, nonnegative: true }) }),
  duration_months: s.number({ int: true, nonnegative: true }), price: s.object({ currency: s.literal("MXN"), amount_micro: s.string({ regex: /^\d{1,18}$/ }), period: s.enumOf(["month", "year"]), plus_tax: s.nullish(s.boolean()) }),
  discount: s.nullish(s.object({ percent: s.number({ int: true, nonnegative: true }), months: s.number({ int: true, nonnegative: true }) })),
  due_today: s.object({ amount_micro: s.literal("0") }), at_end: s.literal("ends"), payment_method: s.literal("external_contract"),
});
const agreementCode = s.object({ code: s.string(), state: s.enumOf(["open", "redeemed", "expired", "revoked"]), code_expires_at: s.string(), agreement: agreementTerms, organization_id: s.nullish(s.string()), ends_at: s.nullish(s.string()) });
const redeemedAgreement = s.object({ organization_id: s.string({ regex: /^org_[A-Za-z0-9]{1,64}$/ }), ends_at: s.nullish(s.string()) });
export type AgreementTerms = s.Infer<typeof agreementTerms>;
export type AgreementCode = s.Infer<typeof agreementCode>;

export class PromotionCodeFormatError extends Error {
  constructor() { super("promotion_code_invalid"); }
}

function promotionCode(code: string | undefined) {
  if (code !== undefined && (code.length === 0 || code.length > 64 || /[^A-Za-z0-9_-]/.test(code))) {
    throw new PromotionCodeFormatError();
  }
  return code;
}

/** Consultar un código solo lee, pero va en el cuerpo: en la dirección quedaría en los registros. */
export const agreementLookup = (code: string) => ({ path: "billing/agreement-codes/lookup", body: { code } });

export function billingV2(transport: Transport, organizationId: string | null) {
  const read = async <T>(path: string, schema: s.Schema<T>, signal?: AbortSignal) => schema.parse(await (await transport.call(path, { signal: signal ?? AbortSignal.timeout(15000) })).json());
  const write = async <T>(path: string, body: unknown, key: string, schema: s.Schema<T>) => schema.parse(await (await transport.mutation(path, {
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
    /** 404 si no existe o si la persona no administra la organización del link: el servidor no distingue. */
    async paymentLink(id: string, signal?: AbortSignal) {
      const link = await read(`billing/payment-links/${encodeURIComponent(id)}`, paymentLink, signal);
      if (link.payment_link_id !== id) throw new Error("payment_link_id_mismatch");
      return link;
    },
    openPaymentLink: (id: string, key: string) => write(`billing/payment-links/${encodeURIComponent(id)}/checkout`, undefined, key, checkout),
    /** 404 si no existe o si es de otro correo: el servidor no distingue. */
    async agreementCode(code: string, signal?: AbortSignal) {
      const { path, body } = agreementLookup(code);
      const value = agreementCode.parse(await (await transport.mutation(path, { signal: signal ?? AbortSignal.timeout(15000), headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json());
      if (value.code !== code) throw new Error("agreement_code_mismatch");
      if (!value.agreement.duration_months || (value.agreement.discount?.percent ?? 0) > 100) throw new Error("agreement_unsupported");
      return value;
    },
    redeemAgreement: (code: string, organization_name: string, key: string) => write("billing/agreement-codes/redeem", { code, organization_name, accepted: true }, key, redeemedAgreement),
    portal: (key: string) => write("billing/portal-sessions", undefined, key, portal),
  };
}

/** Proyección del saldo estable de Treasury (`balance`, con respaldo a `available` en despliegues previos). */
export function availableDanilCredits(value: unknown, organizationId: string): number | null {
  if (!value || typeof value !== "object") return null;
  const { organization_id, balance: ledgerBalance, available } = value as {
    organization_id?: unknown;
    balance?: unknown;
    available?: unknown;
  };
  const selected = ledgerBalance !== undefined ? ledgerBalance : available;
  if (organization_id !== organizationId || !selected || typeof selected !== "object") return null;
  const { currency, amount_micro } = selected as { currency?: unknown; amount_micro?: unknown };
  if (currency !== "MXN" || typeof amount_micro !== "string" || !/^(0|[1-9][0-9]{0,18})$/.test(amount_micro)) return null;
  if (BigInt(amount_micro) > 9223372036854775807n) return null;
  return Number(amount_micro) / 1_000_000;
}

/**
 * El saldo por contexto en la caché de la app (`queryKeys.balance`, `STALE_MS.balance`): el compositor, los menús, el
 * tooltip y el aviso del plan comparten una lectura, sin sondeo; ningún saldo sin eco alimenta un grupo. Solo se
 * guarda una respuesta 2xx: un 4xx/5xx o un fallo se vuelve a pedir. `clear` invalida todos los saldos (una compra,
 * un canje o cerrar sesión).
 */
export function creditsBalanceReads(transport: ReturnType<typeof edgeTransport>, queries: QueryClient, orgOf?: (context: string) => string | null) {
  return {
    clear: () => void queries.invalidateQueries({ queryKey: ["credits", "balance"], refetchType: "none" }),
    read: (context: string): Promise<GroupReply> => fetchReply(queries, {
      queryKey: queryKeys.balance(context),
      staleTime: STALE_MS.balance,
      queryFn: async () => {
        const response = await transport.call("credits/balance", { headers: { "X-Danil-Session": context } });
        if (response.ok && (response.headers.get("X-Danil-Session-Applied") !== context || (orgOf && (!orgOf(context) || response.headers.get("X-Danil-Session-Applied-Org") !== orgOf(context))))) throw { detail: "session_echo_mismatch" };
        return { status: response.status, body: await response.json() } as GroupReply;
      },
    }),
  };
}

