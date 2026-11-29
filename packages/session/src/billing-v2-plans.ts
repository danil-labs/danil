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

/**
 * Las tarjetas de `/billing`: las de `checkoutPlans` más cada variante comercial que el catálogo anuncia en
 * `display_variants` (hoy Business = Team + edición `business`, con su complemento de 0 MXN), justo después de su
 * plan y a su precio. Se compra con `{ plan_key, variant }`; el plan vendido sigue siendo `plan_key`. Una variante
 * sin precio vendible no se ofrece. `checkoutPlans` no cambia: lo usa la creación de organización tal cual.
 */
export function displayPlans(catalog: Catalog) {
  return checkoutPlans(catalog).flatMap<ListedPlan & { label?: string; variant?: string; base?: string }>(item => {
    const plan = catalog.plans.find(entry => entry.plan_key === item.id);
    const variants = (plan?.display_variants ?? []).filter(variant => variant.plan_key === item.id && /^[a-z][a-z0-9_]{0,31}$/.test(variant.variant));
    return [item, ...variants.map(variant => ({
      id: variant.variant, label: variant.display_name, variant: variant.variant, base: item.id, price: item.price, pricePending: item.pricePending, facts: item.facts,
      choice: item.choice ? { plan_key: item.choice.plan_key, variant: variant.variant } : null,
    }))];
  });
}
