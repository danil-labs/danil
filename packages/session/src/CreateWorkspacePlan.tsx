import { createEffect, createResource, createSignal, For, onCleanup, Show, untrack } from "solid-js";
import { t } from "../../ui/src/lib/i18n";
import { Button } from "../../ui/src/Button";
import { Input } from "../../ui/src/Input";
import { SettingsRow } from "../../features/settings/src/index";
import type { billingV2 } from "../../platform-client/src/treasury";
import { rememberBillingReturn } from "../../platform-client/src/billing-route";
import { PlatformSessionError } from "./platform-session";
import { BillingPromotionField, promotionCodeInvalid } from "./BillingPromotionField";
import { displayPlans } from "./billing-v2-plans";
import { PAYMENT_URL_DEADLINE_MS } from "./billing-v2-return";
import { billingErrorMessage } from "./billing-v2-errors";
import { startWorkspaceCheckout } from "./create-workspace-checkout";
import { BillingCard, BillingLoading, BillingNotice, displayMoney, Eyebrow, INK, PlanTier, PlanTypePicker, SECONDARY } from "./BillingPageView";

type Api = ReturnType<typeof billingV2>;
type Choice = "pro" | "team";

const PAID = new Set(["pro", "team", "business", "enterprise"]);
const transient = (error: unknown) => !(error instanceof PlatformSessionError) || [404, 429, 501, 503].includes(error.status);

/**
 * «Crear workspace» (el «+» del riel, en web, `/m` y Desk): crear un workspace es elegir un plan.
 * - **Pro**: el workspace personal, sobre la organización personal (`checkout`, `intent: "upgrade"`). No se ofrece si
 *   la organización personal ya tiene un plan de pago, y no aparece si no se conoce la organización personal.
 * - **Team**: una organización de equipo nueva (D-P15, `createOrganization`, `intent: "new_organization"`) con su
 *   nombre y «Elige tu tipo» (Team por defecto, sin paquete; o Business, con los agentes de negocio).
 * Ambos aceptan código promocional y llevan al checkout de Stripe. El diseño es el de `/billing`.
 */
export default function CreateWorkspacePlan(props: { api: Api; context: string; personalPlan?: string; selectPersonal?: () => Promise<void>; initialPromotion?: string }) {
  const api = untrack(() => props.api);
  const lifetime = new AbortController();
  onCleanup(() => lifetime.abort());
  const [catalog, { refetch }] = createResource(() => api.catalog());
  const [chosen, setChosen] = createSignal<Choice>();
  const [variant, setVariant] = createSignal<string>();
  const [name, setName] = createSignal("");
  const [promotion, setPromotion] = createSignal(props.initialPromotion ?? "");
  const [promotionInvalid, setPromotionInvalid] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [preparing, setPreparing] = createSignal(false);
  const [failure, setFailure] = createSignal("");

  // Regla 10: un catálogo que no responde (404/429/501/503 o la red) se reintenta solo, con espera creciente.
  let retryDelay = 2000;
  createEffect(() => {
    const error = catalog.error;
    if (!error || !transient(error)) { retryDelay = 2000; return; }
    const after = error instanceof PlatformSessionError ? Math.max(0, Number(error.retryAfter) * 1000 || 0) : 0;
    const timer = setTimeout(() => void refetch(), Math.max(after, retryDelay * (0.75 + Math.random() * 0.5)));
    retryDelay = Math.min(retryDelay * 2, 30000);
    onCleanup(() => clearTimeout(timer));
  });

  const proOwned = () => PAID.has(props.personalPlan ?? "");
  const plans = () => {
    const data = catalog.error ? undefined : catalog();
    return data ? displayPlans(data).filter(item => ((item.id === "pro" && !!props.selectPersonal) || item.id === "team") && item.choice && item.price) : [];
  };
  const selected = () => plans().find(item => item.id === chosen());
  const team = () => chosen() === "team";
  const ready = () => !!selected() && (!team() || !!name().trim());

  async function submit() {
    const option = selected();
    const data = catalog();
    if (busy() || !option || !data) return;
    setBusy(true); setFailure(""); setPromotionInvalid(false);
    const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(PAYMENT_URL_DEADLINE_MS)]);
    try {
      if (option.id === "pro") await props.selectPersonal?.();
      const { url, checkoutId } = await startWorkspaceCheckout(api, {
        choice: option.id === "pro" ? { plan: "pro" } : { plan: "team", name: name(), variant: variant() },
        version: data.catalog_version, promotion: promotion(), context: props.context,
        storage: sessionStorage, signal, preparing: () => setPreparing(true),
      });
      lifetime.signal.throwIfAborted();
      rememberBillingReturn(checkoutId);
      window.location.assign(url);
    } catch (error) {
      if (lifetime.signal.aborted) return;
      if (promotionCodeInvalid(error)) setPromotionInvalid(true);
      else setFailure(billingErrorMessage(error));
    } finally { if (!lifetime.signal.aborted) { setPreparing(false); setBusy(false); } }
  }

  function pick(id: Choice) { setChosen(id); setVariant(undefined); setFailure(""); setPromotionInvalid(false); }
  function back() { setChosen(undefined); setFailure(""); setPromotionInvalid(false); }

  const action = (id: string) => <Show when={id !== "pro" || !proOwned()} fallback={<Button variant="secondary" class={SECONDARY} disabled>{t("web.billing_v2.your_current_plan")}</Button>}>
    <Button data-create-workspace-plan={id} class={id === "team" ? INK : SECONDARY} variant={id === "team" ? undefined : "secondary"} disabled={busy()} onClick={() => pick(id as Choice)}>{t("web.billing_v2.choose")}</Button>
  </Show>;

  return <div class="grid gap-10" data-create-workspace="">
    <header class="grid gap-4">
      <Eyebrow>{t("web.billing_v2.create_eyebrow")}</Eyebrow>
      <h1 class="m-0 text-[clamp(30px,4.2vw,48px)] leading-[1.05] font-semibold tracking-[-0.04em] text-neutral-950">{t("web.billing_v2.create_title")}</h1>
      <p class="m-0 max-w-[600px] text-lead leading-[1.55] text-neutral-700">{t("web.billing_v2.create_lead")}</p>
    </header>
    <Show when={preparing()}><p role="status" class="m-0 text-body text-neutral-700">{t("web.billing_v2.checkout_preparing")}</p></Show>
    <Show when={failure()}><BillingNotice urgent message={t(failure())} /></Show>
    <Show when={!catalog.loading || catalog.latest} fallback={<BillingLoading />}>
      <Show when={!catalog.error} fallback={<BillingNotice message={t(catalog.error instanceof PlatformSessionError && (catalog.error.status === 503 || catalog.error.code === "plan_price_pending") ? "web.billing_v2.unavailable_plans" : billingErrorMessage(catalog.error))} onRetry={transient(catalog.error) ? () => void refetch() : undefined} />}>
        <Show when={plans().length} fallback={<BillingNotice message={t("web.billing_v2.unavailable_plans")} />}>
          <Show when={selected()} fallback={
            <div class="grid max-w-[760px] gap-x-3.5 gap-y-7 pt-3 sm:grid-cols-2">
              <For each={plans()}>{item => <PlanTier id={item.id} price={item.price} facts={item.facts} featured={item.id === "team"} current={item.id === "pro" && proOwned()} action={action(item.id)} />}</For>
            </div>
          }>{option =>
            <div class="grid gap-6 lg:grid-cols-[minmax(0,360px)_minmax(0,1fr)] lg:items-start">
              <PlanTier id={variant() ?? option().id} label={option().types.find(type => type.variant === variant())?.label} price={option().price} facts={option().facts} featured={team()} />
              <BillingCard title={t(`web.billing_v2.plan_${option().id}`)}>
                <Show when={option().price}>{price => <p class="m-0 text-body text-neutral-700">{displayMoney(price())} MXN / {t("web.billing_v2.month")}</p>}</Show>
                <Show when={team()}>
                  <p role="status" class="m-0 text-ui text-neutral-500">{t("web.billing_v2.new_org_note")}</p>
                  <SettingsRow label={<label for="create-workspace-org-name">{t("web.billing_v2.org_name")}</label>}>
                    <Input id="create-workspace-org-name" value={name()} disabled={busy()} autocomplete="organization" onInput={event => setName(event.currentTarget.value)} />
                  </SettingsRow>
                  <Show when={option().types.length}>
                    <PlanTypePicker plan={option().id} types={option().types} value={variant()} disabled={busy()} onPick={setVariant} />
                  </Show>
                </Show>
                <BillingPromotionField label={t("web.billing_v2.have_code")} value={promotion()} disabled={busy()} invalid={promotionInvalid()}
                  onEdit={next => { setPromotion(next); setPromotionInvalid(false); }} />
                <div class="flex flex-wrap gap-2">
                  <Button class={INK} data-create-workspace-continue="" disabled={busy() || !ready()} onClick={() => void submit()}>{t("web.billing_v2.continue")}</Button>
                  <Button variant="ghost" class={SECONDARY} disabled={busy()} onClick={back}>{t("web.billing_v2.choose_another_plan")}</Button>
                </div>
              </BillingCard>
            </div>
          }</Show>
        </Show>
      </Show>
    </Show>
  </div>;
}
