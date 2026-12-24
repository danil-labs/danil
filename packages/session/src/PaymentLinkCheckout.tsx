import { createSignal, onCleanup, onMount, Show } from "solid-js";
import { t } from "../../ui/src/lib/i18n";
import { df } from "../../ui/src/lib/format";
import { Button } from "../../ui/src/Button";
import { Spinner } from "../../ui/src/Spinner";
import type { billingV2 } from "../../platform-client/src/treasury";
import { BillingCard, BillingNotice, displayMoney } from "./BillingPageView";
import { billingErrorMessage } from "./billing-v2-errors";
import { checkoutReturn, followCheckout, hostedCheckoutUrl, waitWithSignal } from "./billing-v2-return";
import { isPaymentLinkId, linkClosedByServer, linkCheckoutStatus, type PaymentLinkState } from "./payment-link";
import { PlatformSessionError } from "./platform-session";

type Api = Pick<ReturnType<typeof billingV2>, "paymentLink" | "openPaymentLink">;
type Link = Awaited<ReturnType<Api["paymentLink"]>>;

const CLOSED: Partial<Record<PaymentLinkState, string>> = {
  paid: "web.billing_v2.link_paid", expired: "web.billing_v2.link_expired", revoked: "web.billing_v2.link_revoked",
};

/**
 * `/billing?payment_link=plnk_…`: el plan y el precio del link y un botón a la página de pago de Stripe, que treasury
 * crea en ese momento. Al volver (`result=success`) espera a que treasury confirme: la URL nunca dice que se pagó.
 */
export default function PaymentLinkCheckout(props: { api: Api; id: string; app: string; organizationName: (id: string) => string | undefined }) {
  const [link, setLink] = createSignal<Link>();
  const [missing, setMissing] = createSignal(false);
  const [failure, setFailure] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  /** Volvió de pagar o el cobro ya entró: se consulta hasta que el plan quede activo y no se ofrece pagar otra vez. */
  const [confirming, setConfirming] = createSignal(false);
  const [cancelled, setCancelled] = createSignal(false);
  const lifetime = new AbortController();
  onCleanup(() => lifetime.abort());

  async function read() {
    const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(15_000)]);
    const value = await props.api.paymentLink(props.id, signal);
    setLink(value);
    return value;
  }
  async function guarded(work: () => Promise<void>) {
    if (busy()) return;
    setBusy(true); setFailure("");
    try { await work(); }
    catch (error) {
      if (lifetime.signal.aborted) return;
      if (error instanceof PlatformSessionError && error.status === 404) setMissing(true);
      else setFailure(billingErrorMessage(error));
    } finally { if (!lifetime.signal.aborted) setBusy(false); }
  }
  const load = () => guarded(async () => {
    if (!confirming()) {
      if ((await read()).state !== "processing") return;
      setConfirming(true);
    }
    const outcome = await followCheckout({
      cancelled: false,
      read: async () => linkCheckoutStatus((await read()).state),
      wait: ms => waitWithSignal(ms, lifetime.signal),
    });
    if (outcome.kind === "active") setConfirming(false);
  });
  const pay = () => guarded(async () => {
    setCancelled(false);
    try {
      const page = await props.api.openPaymentLink(props.id, crypto.randomUUID());
      location.assign(hostedCheckoutUrl(page.url));
    } catch (error) {
      // Se pagó, venció o se anuló mientras esta página estaba abierta: se enseña su estado, no un error.
      if (!(error instanceof PlatformSessionError) || !linkClosedByServer(error.code)) throw error;
      if ((await read()).state === "open") {
        // Stripe ya cobró y su aviso no ha llegado, o al link le queda menos de lo que dura una página.
        if (error.code === "payment_link_paid") setConfirming(true);
        else setLink(value => value && { ...value, state: "expired" });
      }
    }
  });
  onMount(() => {
    if (!isPaymentLinkId(props.id)) { setMissing(true); return; }
    const url = new URL(location.href);
    setConfirming(url.searchParams.get("result") === "success");
    setCancelled(url.searchParams.get("result") === "cancel");
    const { clean } = checkoutReturn(location.href);
    if (clean !== location.href) history.replaceState(history.state, "", clean);
    void load();
  });
  const planName = (value: Link) => t(`web.billing_v2.plan_${value.plan_key}`);
  const paying = () => link()?.state === "open" && !confirming();

  return <Show when={!missing()} fallback={<BillingNotice message={t("web.billing_v2.link_missing")} />}>
    <Show when={link()} fallback={<Show when={busy()}><Waiting label={t("web.billing_v2.loading")} /></Show>}>{value =>
      <BillingCard title={planName(value())}>
        <div class="grid gap-1 text-body text-neutral-700">
          <Show when={props.organizationName(value().organization_id)}>{name => <p class="m-0 min-w-0 break-words">{t("web.billing_v2.link_for", { organization: name() })}</p>}</Show>
          <Show when={value().tax && value().total} fallback={<p class="m-0"><strong class="text-lg font-semibold text-neutral-950 tabular-nums">${displayMoney(value().price)}</strong> MXN / {t("web.billing_v2.month_plus_tax")}</p>}>
            <dl class="m-0 grid max-w-xs grid-cols-[1fr_auto] items-baseline gap-x-6 gap-y-1 tabular-nums">
              <dt>{t("web.billing_v2.link_price")}</dt><dd class="m-0 text-right">${displayMoney(value().price)}</dd>
              <dt>{t("web.billing_v2.link_tax")}</dt><dd class="m-0 text-right">${displayMoney(value().tax!)}</dd>
              <dt class="font-semibold text-neutral-950">{t("web.billing_v2.link_total")}</dt><dd class="m-0 text-right"><strong class="text-lg font-semibold text-neutral-950">${displayMoney(value().total!)}</strong> MXN</dd>
            </dl>
          </Show>
          <Show when={paying()}><p class="m-0 text-ui text-neutral-500">{t("web.billing_v2.link_expires", { date: df({ dateStyle: "medium", timeStyle: "short" }).format(new Date(value().expires_at)) })}</p></Show>
        </div>
        <Show when={confirming()}>
          <Show when={busy()} fallback={<p role="status" class="m-0 text-body text-neutral-700">{t("web.billing_v2.checkout_processing")}</p>}>
            <Waiting label={t(value().state === "processing" ? "web.billing_v2.checkout_paid_pending" : "web.billing_v2.checkout_pending")} />
          </Show>
          <Show when={!busy() && !failure()}><div><Button variant="secondary" onClick={() => void load()}>{t("web.billing_v2.check_again")}</Button></div></Show>
        </Show>
        <Show when={!confirming() && CLOSED[value().state]}>{key => <p role="status" class="m-0 text-body text-neutral-700">{t(key())}</p>}</Show>
        <Show when={paying() && cancelled()}><p role="status" class="m-0 text-body text-neutral-700">{t("web.billing_v2.checkout_cancel_notice")}</p></Show>
        <Show when={paying()}><Button size="lg" disabled={busy()} onClick={() => void pay()}>{t(busy() ? "web.billing_v2.checkout_preparing" : "web.billing_v2.link_pay")}</Button></Show>
        <Show when={!confirming() && value().state === "paid"}><div><Button as="a" href={props.app}>{t("web.billing_v2.open_app")}</Button></div></Show>
      </BillingCard>
    }</Show>
    <Show when={failure()}>{message => <Failure message={t(message())} onRetry={paying() ? undefined : () => void load()} />}</Show>
  </Show>;
}

function Waiting(props: { label: string }) {
  return <p role="status" class="m-0 flex items-center gap-2.5 text-body text-neutral-700"><Spinner size={16} />{props.label}</p>;
}

/** Aquí nada se reintenta solo: «Reintentar» solo en la lectura; para pagar está el propio botón. */
function Failure(props: { message: string; onRetry?: () => void }) {
  return <div role="alert" class="grid justify-items-start gap-3 text-body text-neutral-700">
    <p class="m-0">{props.message}</p>
    <Show when={props.onRetry}>{retry => <Button variant="secondary" size="sm" onClick={() => retry()()}>{t("web.computers.retry")}</Button>}</Show>
  </div>;
}
