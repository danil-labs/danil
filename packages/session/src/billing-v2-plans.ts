import type { billingV2 } from "../../platform-client/src/treasury.ts";
import type { PlanChoice } from "../../platform-client/src/treasury-config.ts";

type Catalog = Awaited<ReturnType<ReturnType<typeof billingV2>["catalog"]>>;
type Money = NonNullable<Catalog["plans"][number]["price"]>;

/** Lo que la tarjeta muestra del catálogo; cada dato es opcional y la tarjeta omite el que falte (R10). */
export type PlanFacts = { ramMib?: number; seats?: number; includedCredits?: Money };

type ListedPlan = { id: string; price: Catalog["plans"][number]["price"]; choice: PlanChoice | null; pricePending?: boolean; facts: PlanFacts };

function factsOf(plan: Catalog["plans"][number]): PlanFacts {
  const ram = plan.resource_spec?.ram_mib;
  const credits = plan.included_credits;
  return {
    ramMib: ram && ram > 0 ? ram : undefined,
    seats: plan.seats_included && plan.seats_included > 0 ? plan.seats_included : undefined,
    includedCredits: credits && BigInt(credits.amount_micro) > 0n ? credits : undefined,
  };
}

export function checkoutPlans(catalog: Catalog) {
  return catalog.plans.flatMap<ListedPlan>(plan => {
    const key = plan.plan_key;
    const facts = factsOf(plan);
    if (key === "free" || key === "enterprise") return [{ id: key, price: plan.price, choice: null, facts }];
    if (key !== "pro" && key !== "team") return [];
    const choice: PlanChoice | null = plan.sellable && plan.price && !plan.price_pending ? { plan_key: key } : null;
    return [{ id: key, price: plan.price, pricePending: plan.price_pending, choice, facts }];
  });
}

/** Un tipo dentro de un plan (hoy Business dentro de Team): mismo precio y recursos; se compra con `{ plan_key, variant }`. */
export type PlanType = { variant: string; label: string };

/**
 * Las tarjetas de `/billing`: Free, Pro, Team (y Enterprise aparte). Las variantes comerciales que el catálogo anuncia
 * en `display_variants` (hoy Business = Team + edición `business`) **no** son tarjetas: van como `types` de su plan, y
 * el paso de compra ofrece «Elige tu tipo» (el plan sin tipo es la opción por defecto). Una variante cuyo plan no es
 * vendible no se ofrece. `checkoutPlans` no cambia: lo usa la creación de organización tal cual.
 */
export function displayPlans(catalog: Catalog) {
  return checkoutPlans(catalog).map<ListedPlan & { types: PlanType[] }>(item => {
    const plan = catalog.plans.find(entry => entry.plan_key === item.id);
    const types = item.choice
      ? (plan?.display_variants ?? [])
        .filter(variant => variant.plan_key === item.id && /^[a-z][a-z0-9_]{0,31}$/.test(variant.variant))
        .map(variant => ({ variant: variant.variant, label: variant.display_name }))
      : [];
    return { ...item, types };
  });
}
