import { For, Show, type JSX } from "solid-js";
import { t } from "../../ui/src/lib/i18n";
import { Button } from "../../ui/src/Button";
import { Skeleton } from "../../ui/src/Skeleton";
import { cn } from "../../ui/src/lib/utils";
import type { PlanFacts } from "./billing-v2-plans";
import { TRANSACTION_KINDS } from "./billing-v2-transactions";

/**
 * La página `/billing` con la línea de la landing (`danil.ai/plans/`): monocromo, Geist, tarjetas de 16 px con
 * borde fino, precio grande con la unidad en gris, el plan destacado con borde de tinta y su insignia en mono.
 * Los colores salen de los tokens de `packages/ui` (la escala de neutros se invierte con el tema), así que el
 * oscuro y el claro salen del mismo marcado. Solo es presentación: la lógica vive en `BillingPlan`.
 */

import type { Money } from "./billing-v2-transactions";

export type { Money };

export function displayMoney(value: Money) {
  const micro = BigInt(value.amount_micro);
  const absolute = micro < 0n ? -micro : micro;
  const cents = (absolute + 5000n) / 10000n;
  return `${micro < 0n ? "-" : ""}${(cents / 100n).toLocaleString()}.${String(cents % 100n).padStart(2, "0")}`;
}

/** El precio de la tarjeta, como la landing: `$599` sin centavos cuando son cero. */
function planPrice(value: Money) {
  const shown = displayMoney(value);
  return `$${shown.endsWith(".00") ? shown.slice(0, -3) : shown}`;
}

/** El botón de tinta de la landing (`.btn`): fondo `fg`, texto `bg`. */
export const INK = "min-h-11 rounded-[10px] px-5 text-[15px] font-medium bg-neutral-950 text-neutral-50 hover:bg-neutral-900";
/** El secundario de la landing (`.btn.sec`). */
export const SECONDARY = "min-h-11 rounded-[10px] px-5 text-[15px] font-medium";

export function Eyebrow(props: { children: JSX.Element }) {
  return <p class="m-0 font-mono text-label tracking-[0.08em] text-neutral-500 uppercase">{props.children}</p>;
}

/** Una sección de la página: título a la izquierda, su acción a la derecha y su contenido en una tarjeta. */
export function BillingCard(props: { title: JSX.Element; aside?: JSX.Element; class?: string; children: JSX.Element }) {
  return <section class={cn("grid min-w-0 content-start gap-4 rounded-2xl border border-border bg-surface p-5 sm:p-6", props.class)}>
    <header class="flex min-w-0 flex-wrap items-center justify-between gap-3">
      <h2 class="m-0 text-base font-semibold text-neutral-950">{props.title}</h2>
      {props.aside}
    </header>
    {props.children}
  </section>;
}

/**
 * El único estado de error de una sección. Un fallo pasajero (404/429/501/503 o la red) dice que se reintenta solo
 * y ofrece «Reintentar»; uno definitivo (403) solo lo dice. `urgent` (rol `alert`) es para lo que impide usar la
 * página entera o una acción que la persona acaba de pedir; una sección que se reintenta sola es `status`.
 */
export function BillingNotice(props: { title?: string; message: string; onRetry?: () => void; urgent?: boolean; class?: string }) {
  return <div role={props.urgent ? "alert" : "status"} class={cn("grid gap-3 rounded-xl border border-dashed border-border-strong bg-surface-muted/60 p-4 sm:flex sm:items-center sm:justify-between", props.class)}>
    <div class="grid min-w-0 gap-1">
      <Show when={props.title}><p class="m-0 text-body font-semibold text-neutral-950">{props.title}</p></Show>
      <p class="m-0 text-body text-neutral-700">{props.message}</p>
      <Show when={props.onRetry}><p class="m-0 text-ui text-neutral-500">{t("web.billing_v2.retrying_alone")}</p></Show>
    </div>
    <Show when={props.onRetry}>{retry => <Button variant="secondary" class="min-h-9 rounded-[10px]" onClick={() => retry()()}>{t("web.computers.retry")}</Button>}</Show>
  </div>;
}

export function BillingLoading() {
  return <div role="status" aria-label={t("web.billing_v2.loading")} class="grid gap-6">
    <div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"><For each={[0, 1, 2, 3]}>{() => <Skeleton class="h-72 rounded-2xl" />}</For></div>
    <div class="grid gap-6 lg:grid-cols-2"><Skeleton class="h-44 rounded-2xl" /><Skeleton class="h-44 rounded-2xl" /></div>
  </div>;
}

const DESCRIPTION: Record<string, string> = {
  free: "web.billing_v2.desc_free", pro: "web.billing_v2.desc_pro", team: "web.billing_v2.desc_team", business: "web.billing_v2.desc_business", enterprise: "web.billing_v2.desc_enterprise",
};

function facts(id: string, value: PlanFacts) {
  const items: string[] = [];
  if (value.ramMib) items.push(t("web.billing_v2.fact_ram", { gb: String(Math.round(value.ramMib / 1024)) }));
  if (value.seats) items.push(t(value.seats === 1 ? "web.billing_v2.fact_seat" : "web.billing_v2.fact_seats", { count: String(value.seats) }));
  if (value.includedCredits) items.push(t("web.billing_v2.fact_credits", { amount: planPrice(value.includedCredits) }));
  if (id === "free") items.push(t("web.billing_v2.fact_desktop"));
  if (id === "business") items.unshift(t("web.billing_v2.fact_business_agents"));
  return items;
}

function Check() {
  return <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="mt-0.5 text-neutral-950"><path d="M3.5 8.5l3 3 6-7" /></svg>;
}

/** La tarjeta de un plan, como `.tier` de la landing. `featured` es el plan para equipos (Team), sin insignia. */
export function PlanTier(props: { id: string; label?: string; price: Money | null; facts: PlanFacts; featured?: boolean; current?: boolean; action?: JSX.Element }) {
  return <article class={cn(
    "relative flex min-w-0 flex-col rounded-2xl border bg-surface px-6 pt-7 pb-6",
    props.featured ? "border-neutral-950 shadow-[0_0_0_1px_var(--color-neutral-950)]" : "border-border",
  )}>
    <div class="flex items-center justify-between gap-2">
      <strong class="text-base font-semibold text-neutral-950">{props.label ?? t(`web.billing_v2.plan_${props.id}`)}</strong>
      <Show when={props.current}><span class="rounded-full border border-border-strong px-2 py-0.5 font-mono text-[11px] tracking-[0.04em] text-neutral-500 uppercase">{t("web.billing_v2.current")}</span></Show>
    </div>
    <p class="mt-[18px] mb-0 text-[34px] leading-none font-semibold tracking-[-0.035em] whitespace-nowrap text-neutral-950 sm:text-[38px]">
      <Show when={props.price} fallback={<span class="text-[28px] sm:text-[30px]">{t("web.billing_v2.contact_price")}</span>}>{price => <Show when={BigInt(price().amount_micro) > 0n} fallback={t("web.billing_v2.free_price")}>
        {planPrice(price())}<small class="ml-1 text-[13px] font-normal tracking-normal text-neutral-500">MXN / {t("web.billing_v2.month_plus_tax")}</small>
      </Show>}</Show>
    </p>
    <Show when={DESCRIPTION[props.id]}>{key => <p class="mt-[18px] mb-0 text-[15px] leading-[1.45] text-neutral-700 sm:min-h-[44px]">{t(key())}</p>}</Show>
    <Show when={props.action}><div class="mt-[18px] grid">{props.action}</div></Show>
    <Show when={facts(props.id, props.facts).length}>
      <ul class="m-0 mt-6 grid list-none gap-[11px] border-t border-border p-0 pt-5 text-[14.5px] text-neutral-700">
        <For each={facts(props.id, props.facts)}>{item => <li class="grid grid-cols-[18px_1fr] gap-2 leading-[1.4]"><Check /><span>{item}</span></li>}</For>
      </ul>
    </Show>
  </article>;
}

/**
 * «Elige tu tipo» dentro de un plan (hoy Team o Business): mismo precio y recursos. La primera opción es el plan sin
 * tipo (por defecto, sin paquete); cada tipo del catálogo va después. `value` es la variante elegida o nada.
 */
export function PlanTypePicker(props: { plan: string; types: { variant: string; label: string }[]; value?: string; disabled?: boolean; onPick: (variant: string | undefined) => void }) {
  const options = () => [{ variant: undefined as string | undefined, label: t(`web.billing_v2.plan_${props.plan}`) }, ...props.types];
  const hint = () => props.value === "business" ? "web.billing_v2.type_hint_business" : props.value === undefined ? "web.billing_v2.type_hint_default" : undefined;
  return <div class="grid gap-2" role="group" aria-label={t("web.billing_v2.choose_type")}>
    <p class="m-0 text-ui font-medium text-neutral-950">{t("web.billing_v2.choose_type")}</p>
    <div class="flex flex-wrap gap-2">
      <For each={options()}>{option => <Button class={option.variant === props.value ? INK : SECONDARY} variant={option.variant === props.value ? undefined : "secondary"}
        aria-pressed={option.variant === props.value} disabled={props.disabled} onClick={() => props.onPick(option.variant)}>{option.label}</Button>}</For>
    </div>
    <Show when={hint()}>{key => <p class="m-0 text-ui text-neutral-500">{t(key())}</p>}</Show>
  </div>;
}

/** El plan sin precio de lista (Enterprise) como franja bajo las tarjetas, igual que `.research` de la landing. */
export function PlanStrip(props: { id: string; action?: JSX.Element }) {
  return <article class="flex flex-wrap items-center justify-between gap-4 rounded-[14px] border border-border bg-surface-muted/60 px-6 py-[18px]">
    <p class="m-0 min-w-0 text-[15px] text-neutral-700">
      <strong class="font-semibold text-neutral-950">{t(`web.billing_v2.plan_${props.id}`)}</strong>
      <Show when={DESCRIPTION[props.id]}>{key => <> · {t(key())}</>}</Show>
    </p>
    {props.action}
  </article>;
}

/** Un dato de créditos: la etiqueta en gris, la cifra en tinta y, debajo, qué son en una frase corta. */
export function CreditFigure(props: { label: string; value: string; hint?: string; lead?: boolean }) {
  return <div class={cn("grid min-w-0 content-start gap-1", props.lead && "col-span-full")}>
    <span class="text-ui text-neutral-500">{props.label}</span>
    <span class={cn("font-semibold tracking-[-0.02em] text-neutral-950 tabular-nums", props.lead ? "text-[34px] leading-none sm:text-[38px]" : "text-lg")}>{props.value}</span>
    <Show when={props.hint}><span class="text-ui leading-snug text-neutral-500">{props.hint}</span></Show>
  </div>;
}

/** Una fila del historial: el tipo en palabras, la fecha y el monto con signo a la derecha. */
export function TransactionRow(props: { kind: string; when: string; amount: Money | null }) {
  const label = () => t(TRANSACTION_KINDS.has(props.kind) ? `web.billing_v2.tx_${props.kind}` : "web.billing_v2.tx_other");
  const signed = () => {
    const amount = props.amount;
    if (!amount) return "";
    const micro = BigInt(amount.amount_micro);
    const shown = displayMoney({ ...amount, amount_micro: String(micro < 0n ? -micro : micro) });
    return `${micro < 0n ? "−" : micro > 0n ? "+" : ""}$${shown}`;
  };
  return <li class="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-0.5 border-b border-border py-3 last:border-b-0">
    <span class="min-w-0 truncate text-body text-neutral-950">{label()}</span>
    <span class={cn("row-span-2 text-right text-body font-semibold tabular-nums", props.amount && BigInt(props.amount.amount_micro) < 0n ? "text-neutral-700" : "text-neutral-950")}>{signed()}</span>
    <span class="font-mono text-ui text-neutral-500 tabular-nums">{props.when}</span>
  </li>;
}
