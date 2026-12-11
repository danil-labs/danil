import { Match, Show, Switch } from "solid-js";
import { t } from "../../ui/src/lib/i18n";
import { df } from "../../ui/src/lib/format";
import { Button } from "../../ui/src/Button";
import type { PlanStatus } from "./billing-v2-status";
import { SECONDARY } from "./BillingPageView";

/** «11 ene 2027» en español, «Jan 11, 2027» en inglés: la lengua de la interfaz, en la zona de quien mira. */
export const planDate = (value: string) => df({ day: "numeric", month: "short", year: "numeric" }).format(new Date(value));

/** Lo que pide actuar: la situación, el paso siguiente y, si quien mira puede, el botón que lo resuelve. */
function PlanCallout(props: { message: string; next: string; joined?: boolean; action?: string; busy: boolean; onAction: () => void }) {
  return <div role="status" class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-strong bg-surface-muted/60 px-4 py-3">
    <p class="m-0 min-w-0 text-body text-neutral-950">{props.message} <span class="text-neutral-700">{props.joined ? props.next : `· ${props.next}`}</span></p>
    <Show when={props.action}>{label => <Button variant="secondary" class={SECONDARY} disabled={props.busy} onClick={() => props.onAction()}>{label()}</Button>}</Show>
  </div>;
}

/**
 * La línea de estado bajo «Tu plan: …». Renovación y fin son una línea gris; lo que pide actuar (agregar un método de
 * pago o pagar una factura) va en un recuadro con su botón, que abre el mismo portal que «Administrar suscripción».
 * Sin `canManage` no hay botón: el texto pide a quien paga que lo haga.
 */
export function BillingPlanStatus(props: { status: PlanStatus; plan: string; canManage: boolean; busy: boolean; onPortal: () => void }) {
  const ask = () => props.canManage ? "" : "_ask";
  return <Switch>
    <Match when={props.status.kind === "renews" || props.status.kind === "ends" ? props.status : undefined}>{status =>
      <p class="m-0 text-body text-neutral-700">{t(status().kind === "renews" ? "web.billing_v2.status_renews" : "web.billing_v2.status_ends", { date: planDate(status().date) })}</p>
    }</Match>
    <Match when={props.status.kind === "needs_payment_method" ? props.status : undefined}>{status =>
      <PlanCallout busy={props.busy} onAction={props.onPortal}
        message={t("web.billing_v2.status_payment_method", { plan: props.plan, date: planDate(status().date) })}
        next={t(`web.billing_v2.status_payment_method${props.canManage ? "_action" : "_ask"}`)}
        action={props.canManage ? t("web.billing_v2.add_payment_method") : undefined} />
    }</Match>
    <Match when={props.status.kind === "suspended" ? props.status : undefined}>{status =>
      // Una pausa por fin de plan se resuelve eligiendo otro; por impago o por un pago devuelto, pagando la factura.
      <PlanCallout busy={props.busy} onAction={props.onPortal} joined
        message={t(`web.billing_v2.status_suspended_${status().cause}`)}
        next={t(`web.billing_v2.status_suspended_${status().cause === "cancellation" ? "choose" : "pay"}${ask()}`)}
        action={props.canManage && status().cause !== "cancellation" ? t("web.billing_v2.pay_invoice") : undefined} />
    }</Match>
  </Switch>;
}
