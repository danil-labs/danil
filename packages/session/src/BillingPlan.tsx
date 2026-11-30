import { createEffect, createResource, createSignal, For, onCleanup, onMount, Show, untrack } from "solid-js";
import { t } from "../../ui/src/lib/i18n";
import { Button } from "../../ui/src/Button";
import { BUSINESS_SALES_EMAIL } from "../../features/settings/src/model/sales-contact";
import { SettingsPanel, SettingsRow, SettingsSection } from "../../features/settings/src/index";
import { PlatformSessionError } from "./platform-session";
import { billingScopes, type BillingScope } from "./billing-v2-scopes";
import { BillingPromotionField, promotionCodeInvalid } from "./BillingPromotionField";
import { billingFingerprint } from "./billing-v2-idempotency";
import { Input } from "../../ui/src/Input";
import { displayPlans } from "./billing-v2-plans";
import { bindCreationCheckout, creationKey } from "./billing-v2-idempotency";
import type { billingV2 } from "../../platform-client/src/treasury";
import type { PlanChoice } from "../../platform-client/src/treasury-config";
import { hostedCheckoutUrl, PAYMENT_URL_DEADLINE_MS, paymentInProgress, waitForPaymentUrl } from "./billing-v2-return";
import { rememberBillingReturn } from "../../platform-client/src/billing-route";
import { BillingCard, BillingLoading, BillingNotice, CreditFigure, displayMoney, Eyebrow, INK, PlanStrip, PlanTier, PlanTypePicker, SECONDARY, TransactionRow } from "./BillingPageView";
import { transactionAmount } from "./billing-v2-transactions";

type Api = ReturnType<typeof billingV2>;
type Page = Awaited<ReturnType<Api["transactions"]>>;
type Settled<T> = PromiseSettledResult<T | null>;
type Reads = { catalog: Settled<Awaited<ReturnType<Api["catalog"]>>>; organization: Settled<Awaited<ReturnType<Api["organization"]>>>; balance: Settled<Awaited<ReturnType<Api["balance"]>>>; transactions: Settled<Page> };
type ReadKey = keyof Reads;

const READS: ReadKey[] = ["catalog", "organization", "balance", "transactions"];
const RETRY_FIRST_MS = 2_000;
const RETRY_CEILING_MS = 60_000;
/** Un foco de ventana no relee si la última lectura terminó hace menos de esto. */
const FOCUS_QUIET_MS = 5_000;

/** Regla 10: 404/429/501/503 y la red se reintentan solos; un 4xx definitivo espera al botón. */
const transient = (error: unknown) => !(error instanceof PlatformSessionError) || [404, 429, 501, 503].includes(error.status);

function PagedRows(props: { initial: Page; load: (cursor: string) => Promise<Page>; page?: boolean }) {
  const [page, setPage] = createSignal(props.initial);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");
  const seen = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  onCleanup(() => { disposed = true; clearTimeout(timer); });
  async function more() {
    const cursor = page().next_cursor;
    if (!cursor || busy() || seen.has(cursor)) return;
    clearTimeout(timer); setBusy(true); setError("");
    try {
      const next = await props.load(cursor);
      if (disposed) return;
      if (next.next_cursor === cursor || (next.next_cursor && seen.has(next.next_cursor))) throw new Error("repeated_cursor");
      seen.add(cursor);
      setPage(old => ({ items: [...old.items, ...next.items], next_cursor: next.next_cursor }));
    } catch (cause) {
      if (disposed) return;
      setError(cause instanceof PlatformSessionError && cause.status === 403 ? "web.billing_v2.denied" : "web.billing_v2.error");
      if (cause instanceof PlatformSessionError && [404, 501, 503].includes(cause.status)) timer = setTimeout(() => void more(), 30000);
    } finally { if (!disposed) setBusy(false); }
  }
  const label = (item: Record<string, unknown>) => String(item.kind ?? item.status ?? "");
  const when = (item: Record<string, unknown>) => String(item.occurred_at ?? item.created_at ?? "");
  return <>
    <Show when={page().items.length} fallback={<p class={props.page ? "m-0 text-body text-neutral-500" : undefined}>{t("web.billing_v2.empty")}</p>}>
      <Show when={props.page} fallback={<For each={page().items}>{item => <SettingsRow label={label(item)}><span>{when(item)}</span></SettingsRow>}</For>}>
        <ul class="m-0 grid list-none p-0">
          <For each={page().items}>{item => <TransactionRow kind={label(item)} when={moment(when(item))} amount={transactionAmount(item)} />}</For>
        </ul>
      </Show>
    </Show>
    <Show when={error()}><p role="status" class={props.page ? "m-0 text-ui text-neutral-500" : undefined}>{t(error())}</p></Show>
    <Show when={page().next_cursor}><div><Button variant={props.page ? "secondary" : undefined} class={props.page ? "rounded-[10px]" : undefined} disabled={busy()} onClick={() => void more()}>{t("web.billing_v2.more")}</Button></div></Show>
  </>;
}

/** Una marca con hora se muestra en la zona y la lengua de quien mira; una fecha sola, tal cual. */
function moment(value: string) {
  if (!value.includes("T")) return value;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}
const fulfilled = <T,>(result: PromiseSettledResult<T>): T | null => result.status === "fulfilled" ? result.value : null;
const failed = (result: PromiseSettledResult<unknown>) => result.status === "rejected" ? result.reason : null;
/** El `code` del borde o de treasury dice qué puede hacer la persona; el genérico queda para lo que no se reconoce. */
const CODE_MESSAGES: Record<string, string> = {
  invalid_session: "web.billing_v2.error_session",
  unauthenticated: "web.billing_v2.error_session",
  billing_unavailable: "web.billing_v2.error_unavailable",
  payment_provider_unavailable: "web.billing_v2.error_unavailable",
  promotion_code_unavailable: "web.billing_v2.error_promotion_unavailable",
  organization_reservation_limit_reached: "web.billing_v2.error_reservation_limit",
  idempotency_key_reused: "web.billing_v2.error_checkout_in_progress",
  subscription_already_active: "web.billing_v2.error_already_active",
  organization_has_agreement: "web.billing_v2.error_agreement",
  catalog_version_stale: "web.billing_v2.error_catalog_stale",
  plan_not_sellable: "web.billing_v2.error_not_sellable",
  variant_not_sellable: "web.billing_v2.error_not_sellable",
  plan_price_pending: "web.billing_v2.error_not_sellable",
  invalid_request: "web.billing_v2.error_invalid_request",
};
const message = (error: unknown) => {
  if (error instanceof TypeError) return "web.billing_v2.error_network";
  if (!(error instanceof PlatformSessionError)) return "web.billing_v2.error";
  const known = error.code ? CODE_MESSAGES[error.code] : undefined;
  if (known) return known;
  if (error.status === 401) return "web.billing_v2.error_session";
  if (error.status === 403) return "web.billing_v2.denied";
  if (error.status === 429) return "web.billing_v2.error_rate_limited";
  if (error.status >= 500) return "web.billing_v2.error_unavailable";
  return "web.billing_v2.error";
};
async function settle<T>(read: () => Promise<T> | null): Promise<Settled<T>> {
  try { return { status: "fulfilled", value: await read() }; } catch (reason) { return { status: "rejected", reason }; }
}
/** Nada de cobro respondió y todo lo que falló es pasajero: el servicio está caído, no una sección. */
const outage = (value: Reads) => READS.every(key => { const result: Settled<unknown> = value[key]; return result.status === "rejected" ? transient(result.reason) : result.value === null; })
  && READS.some(key => value[key].status === "rejected");

export default function BillingPlan(props: { api: Api; role: () => string; context: string; fallbackPlan?: string; summaryHref?: string; initialPlan?: string; initialVariant?: string; initialPromotion?: string; revision?: number; personal?: boolean }) {
  const summary = () => props.summaryHref !== undefined;
  const permitted = (scope: BillingScope) => billingScopes(props.role()).includes(scope);
  const lifetime = new AbortController();
  onCleanup(() => lifetime.abort());
  const [preparing, setPreparing] = createSignal(false);
  const [promotion, setPromotion] = createSignal(props.initialPromotion ?? "");
  // `?plan=business` (enlaces viejos) es Team con el tipo Business; el tipo también llega por `?variant=`.
  const legacyType = props.initialPlan === "business";
  const [selected, setSelected] = createSignal(legacyType ? "team" : props.initialPlan);
  const [variant, setVariant] = createSignal<string | undefined>(props.initialVariant ?? (legacyType ? "business" : undefined));
  const [promotionInvalid, setPromotionInvalid] = createSignal(false);
  const [failure, setFailure] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const [revision, refresh] = createSignal(0);
  const readers: Record<ReadKey, () => Promise<unknown> | null> = {
    catalog: () => summary() ? null : props.api.catalog(),
    organization: () => permitted("billing.read") ? props.api.organization() : null,
    balance: () => permitted("credits.read") ? props.api.balance() : null,
    transactions: () => !summary() && permitted("credits.read") ? props.api.transactions() : null,
  };
  // Un reintento automático (o «Reintentar») solo relee lo que falló. Si el cobro entero está caído, primero
  // tantea con una sola lectura: así una caída larga no llena la consola con cuatro errores por vuelta.
  let reuse = false;
  let lastLoad = 0;
  const [data] = createResource(() => [revision(), props.revision, props.role()] as const, async (_source, info): Promise<Reads> => {
    const previous = reuse ? info.value as Reads | undefined : undefined;
    reuse = false;
    try {
      if (!previous) {
        const [catalog, organization, balance, transactions] = await Promise.all(READS.map(key => settle(readers[key])));
        return { catalog, organization, balance, transactions } as Reads;
      }
      const next = { ...previous };
      const pending = READS.filter(key => previous[key].status === "rejected");
      if (outage(previous) && pending.length > 1) {
        const probe = pending.shift() as ReadKey;
        (next as Record<ReadKey, unknown>)[probe] = await settle(readers[probe]);
        if (next[probe].status === "rejected") return next;
      }
      const results = await Promise.all(pending.map(key => settle(readers[key])));
      pending.forEach((key, index) => { (next as Record<ReadKey, unknown>)[key] = results[index]; });
      return next;
    } finally { lastLoad = Date.now(); }
  });
  const currentPlan = (value: Reads) => {
    const org = fulfilled(value.organization);
    const key = org?.plan_key ?? props.fallbackPlan;
    // Business es Team con su edición: se muestra y se marca como tal, pero se compara con Team para no ofrecer el hermano.
    const id = !summary() && key === "team" && org?.edition === "business" ? "business" : key;
    return { id, base: key, label: id ? t(`web.billing_v2.plan_${id}`) : "" };
  };
  const paid = (key: string | undefined) => key === "pro" || key === "team" || key === "business" || key === "enterprise";
  const pendingPrefix = () => `danil.billing.${props.context}.`;
  const keyFor = (action: string) => { const storageKey = `${pendingPrefix()}key.${action}`; const key = sessionStorage.getItem(storageKey) ?? crypto.randomUUID(); sessionStorage.setItem(storageKey, key); return key; };
  async function run(action: string, operation: (key: string, signal: AbortSignal) => Promise<unknown>, promotionCode?: string) {
    if (busy()) return;
    setBusy(true); setFailure(""); setPromotionInvalid(false);
    const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(PAYMENT_URL_DEADLINE_MS)]);
    try {
      const scopedAction = promotionCode ? `${action}:${await billingFingerprint(promotionCode)}` : action;
      signal.throwIfAborted();
      await operation(keyFor(scopedAction), signal);
      sessionStorage.removeItem(`${pendingPrefix()}key.${scopedAction}`);
      refresh(n => n + 1);
    } catch (error) {
      if (lifetime.signal.aborted) return;
      if (promotionCodeInvalid(error)) setPromotionInvalid(true);
      else if (error instanceof PlatformSessionError && error.code === "personal_org_not_upgradable_to_team") setNeedsOrganization(true);
      else setFailure(message(error));
    }
    finally { if (!lifetime.signal.aborted) { setPreparing(false); setBusy(false); } }
  }
  function redirect(url: string, checkoutId?: string) {
    lifetime.signal.throwIfAborted();
    rememberBillingReturn(checkoutId);
    window.location.assign(url);
  }
  async function upgrade(plan: PlanChoice, version: number) {
    const api = props.api;
    const code = promotion().trim() || undefined;
    const option = plan.variant ?? plan.plan_key;
    await run(`checkout:upgrade:${version}:${option}`, async (key, signal) => {
      signal.throwIfAborted();
      const created = await api.checkout(plan.plan_key, version, key, plan.variant, code);
      redirect(await waitForPaymentUrl(created, () => api.checkoutStatus(created.checkout_id, signal), signal, () => setPreparing(true)), created.checkout_id);
    }, code);
  }
  /**
   * D-P15: Team (y Business, que es Team) no se contrata sobre una organización personal; treasury responde
   * `422 personal_org_not_upgradable_to_team`. Ahí se compra con `intent: "new_organization"`, como
   * `NewOrganizationCheckout`, con su llave de creación. Se pide el nombre antes si ya se sabe que es personal y,
   * si no se sabía, cuando treasury lo dice.
   */
  const [organizationName, setOrganizationName] = createSignal("");
  const [needsOrganization, setNeedsOrganization] = createSignal(false);
  const asksOrganization = (choice: PlanChoice) => choice.plan_key === "team" && (!!props.personal || needsOrganization());
  async function create(plan: PlanChoice, version: number) {
    if (busy()) return;
    const api = props.api;
    const code = promotion().trim() || undefined;
    setBusy(true); setFailure(""); setPromotionInvalid(false);
    const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(PAYMENT_URL_DEADLINE_MS)]);
    try {
      const name = organizationName().trim();
      const key = await creationKey(sessionStorage, plan.variant ?? plan.plan_key, version, name, code);
      signal.throwIfAborted();
      const created = await api.createOrganization(plan.plan_key, version, name, key, plan.variant, code);
      bindCreationCheckout(sessionStorage, key, created.checkout_id);
      redirect(await waitForPaymentUrl(created, () => api.checkoutStatus(created.checkout_id, signal), signal, () => setPreparing(true)), created.checkout_id);
    } catch (error) {
      if (lifetime.signal.aborted) return;
      if (promotionCodeInvalid(error)) setPromotionInvalid(true);
      else setFailure(error instanceof Error && error.message === "invalid_organization_name" ? "web.billing_v2.invalid_name" : message(error));
    } finally { if (!lifetime.signal.aborted) { setPreparing(false); setBusy(false); } }
  }
  async function buy(pack: string, version: number) {
    const api = props.api;
    await run(`purchase:${version}:${pack}`, async (key, signal) => {
      const created = await api.purchase(pack, version, key);
      redirect(await waitForPaymentUrl(created, async () => {
        const purchase = await api.purchaseStatus(created.purchase_id, signal);
        return { url: purchase.url, terminal: !paymentInProgress(purchase.state) };
      }, signal, () => setPreparing(true)));
    });
  }
  async function portal() { const api = props.api; await run("portal", async key => redirect(hostedCheckoutUrl((await api.portal(key)).url, "portal"))); }
  const retryable = () => { const value = data.latest; return !!value && READS.some(key => { const error = failed(value[key]); return error !== null && transient(error); }); };
  /** «Reintentar» y el reintento solo: relee lo que falló, sin volver a pedir lo que ya llegó. */
  function retry() { if (data.loading) return; reuse = true; refresh(n => n + 1); }
  function retryNow() { attempt = 0; retry(); }
  let attempt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let waitingForVisible = false;
  function schedule() {
    clearTimeout(timer);
    if (data.loading || lifetime.signal.aborted) return;
    if (!retryable()) { attempt = 0; return; }
    const value = data.latest as Reads;
    const hinted = READS.map(key => failed(value[key])).find(error => error instanceof PlatformSessionError && error.retryAfter) as PlatformSessionError | undefined;
    const after = Math.max(0, Number(hinted?.retryAfter) * 1000 || 0);
    const wait = Math.max(after, Math.min(RETRY_CEILING_MS, RETRY_FIRST_MS * 2 ** attempt++) * (0.8 + Math.random() * 0.4));
    timer = setTimeout(() => {
      // Con la pestaña oculta no se relee: se espera a que vuelva a verse.
      if (document.visibilityState === "hidden") { waitingForVisible = true; return; }
      retry();
    }, wait);
  }
  onMount(() => {
    const refreshOnFocus = () => {
      if (data.loading || Date.now() - lastLoad < FOCUS_QUIET_MS) return;
      if (retryable()) retryNow(); else refresh(n => n + 1);
    };
    const onVisible = () => { if (document.visibilityState === "visible" && waitingForVisible) { waitingForVisible = false; retry(); } };
    window.addEventListener("focus", refreshOnFocus);
    document.addEventListener("visibilitychange", onVisible);
    onCleanup(() => { clearTimeout(timer); window.removeEventListener("focus", refreshOnFocus); document.removeEventListener("visibilitychange", onVisible); });
  });
  // Cada lectura que termina decide la siguiente espera: 2 s, 4 s, 8 s… hasta 60 s (o lo que diga Retry-After).
  createEffect(() => { if (!data.loading) { void data.latest; untrack(schedule); } });
  const settled = () => !data.loading || !!data.latest;

  const sectionError = (error: unknown) => <BillingNotice message={t(message(error))} onRetry={transient(error) ? retryNow : undefined} />;

  const pageView = (value: () => Reads) => {
    const plan = () => currentPlan(value());
    const manage = () => paid(plan().id) && permitted("billing.manage") && fulfilled(value().organization)?.payer.is_you;
    return <div class="grid gap-10">
      <header class="grid gap-4">
        <Eyebrow>{t("web.billing_v2.eyebrow")}</Eyebrow>
        <div class="flex flex-wrap items-end justify-between gap-4">
          <Show when={plan().id} fallback={<h1 class="m-0 text-[clamp(30px,4.2vw,48px)] leading-[1.05] font-semibold tracking-[-0.04em] text-neutral-950">{t("web.billing_v2.your_plan")}</h1>}>
            <h1 class="m-0 text-[clamp(30px,4.2vw,48px)] leading-[1.05] font-semibold tracking-[-0.04em] text-neutral-950">{t("web.billing_v2.current_plan", { plan: plan().label })}</h1>
          </Show>
          <Show when={manage()}><Button variant="secondary" class={SECONDARY} disabled={busy()} onClick={() => void portal()}>{t("web.billing_v2.manage_subscription")}</Button></Show>
        </div>
        <p class="m-0 max-w-[600px] text-lead leading-[1.55] text-neutral-700">{t("web.billing_v2.lead")}</p>
      </header>
      <Show when={outage(value())} fallback={<>
        <Show when={failed(value().catalog)} fallback={
          <Show when={fulfilled(value().catalog)}>{catalog => {
            const plans = () => {
              const current = plan().id;
              const base = plan().base;
              return displayPlans(catalog()).filter(item => !paid(current) || (item.id !== "free" && item.id !== current && item.id !== base));
            };
            /** La tarjeta destacada es Team (el plan para equipos); Business es un tipo dentro de Team, no una tarjeta. */
            const featured = (id: string) => id === "team";
            /** Lo que tiene precio de lista va en tarjetas; Enterprise («Escríbenos») va en la franja de abajo. */
            const tiers = () => plans().filter(item => item.id !== "enterprise");
            const strips = () => plans().filter(item => item.id === "enterprise");
            const action = (item: ReturnType<typeof plans>[number]) => <Show when={item.id !== plan().id} fallback={<Button variant="secondary" class={SECONDARY} disabled>{t("web.billing_v2.your_current_plan")}</Button>}><Show when={item.choice} fallback={<Show when={item.id === "enterprise"} fallback={item.pricePending ? <p role="status" class="m-0 text-ui text-neutral-500">{t("web.billing_v2.unavailable")}</p> : null}>
                      <Button as="a" variant="secondary" class={SECONDARY} href={`mailto:${BUSINESS_SALES_EMAIL}`}>{t("web.billing_v2.contact")}</Button>
                    </Show>}>
                      <Show when={permitted("billing.manage")}>
                        <Button class={featured(item.id) ? INK : SECONDARY} variant={featured(item.id) ? undefined : "secondary"} disabled={busy() || plan().id === item.id} onClick={() => setSelected(item.id)}>{t(plan().id === "free" ? "web.billing_v2.choose" : "web.billing_v2.upgrade")}</Button>
                      </Show>
                    </Show></Show>;
            const review = () => {
              const option = plans().find(item => item.id === selected());
              if (!permitted("billing.manage") || !option?.choice || !option.price || option.id === plan().id) return;
              // Solo se manda `variant` si eligió un tipo que el catálogo ofrece; sin tipo es el plan tal cual (Team sin paquete).
              const type = option.types.find(item => item.variant === variant());
              const choice: PlanChoice = type ? { plan_key: option.choice.plan_key, variant: type.variant } : { plan_key: option.choice.plan_key };
              return { id: option.id, shown: type ? type.variant : option.id, label: type?.label, types: option.types, type: type?.variant, choice, price: option.price, facts: option.facts };
            };
            return <section class="grid gap-5">
              <Show when={failed(value().organization)}>{error => sectionError(error())}</Show>
              <Show when={review()} fallback={<>
                <h2 class="m-0 text-[clamp(22px,2.4vw,28px)] font-semibold tracking-[-0.03em] text-neutral-950">{t(paid(plan().id) ? "web.billing_v2.other_plans" : "web.billing_v2.choose_plan")}</h2>
                <div class={`grid gap-x-3.5 gap-y-7 pt-3 sm:grid-cols-2 ${tiers().length >= 4 ? "xl:grid-cols-4" : "lg:grid-cols-3"}`}>
                  <For each={tiers()}>{item => <PlanTier id={item.id} price={item.price} facts={item.facts} featured={featured(item.id)} current={item.id === plan().id} action={action(item)} />}</For>
                </div>
                <For each={strips()}>{item => <PlanStrip id={item.id} action={action(item)} />}</For>
              </>}>{chosen =>
                <div class="grid gap-6 lg:grid-cols-[minmax(0,360px)_minmax(0,1fr)] lg:items-start">
                  <PlanTier id={chosen().shown} label={chosen().label} price={chosen().price} facts={chosen().facts} featured={featured(chosen().id)} />
                  <BillingCard title={chosen().label ?? t(`web.billing_v2.plan_${chosen().id}`)}>
                    <p class="m-0 text-body text-neutral-700">{displayMoney(chosen().price)} MXN / {t("web.billing_v2.month")}</p>
                    <Show when={chosen().types.length > 0}>
                      <PlanTypePicker plan={chosen().id} types={chosen().types} value={chosen().type} disabled={busy()} onPick={setVariant} />
                    </Show>
                    <BillingPromotionField label={t("web.billing_v2.have_code")} value={promotion()} disabled={busy()} invalid={promotionInvalid()}
                      onEdit={next => { setPromotion(next); setPromotionInvalid(false); }} />
                    <Show when={asksOrganization(chosen().choice)}>
                      <p role="status" class="m-0 text-ui text-neutral-500">{t("web.billing_v2.new_org_note")}</p>
                      <SettingsRow label={<label for="billing-new-org-name">{t("web.billing_v2.org_name")}</label>}>
                        <Input id="billing-new-org-name" value={organizationName()} disabled={busy()} autocomplete="organization" onInput={event => setOrganizationName(event.currentTarget.value)} />
                      </SettingsRow>
                    </Show>
                    <div class="flex flex-wrap gap-2">
                      <Button class={INK} disabled={busy() || (asksOrganization(chosen().choice) && !organizationName().trim())}
                        onClick={() => void (asksOrganization(chosen().choice) ? create(chosen().choice, catalog().catalog_version) : upgrade(chosen().choice, catalog().catalog_version))}>{t("web.billing_v2.continue")}</Button>
                      <Button variant="ghost" class={SECONDARY} disabled={busy()} onClick={() => { setSelected(undefined); setPromotionInvalid(false); setFailure(""); }}>{t("web.billing_v2.choose_another_plan")}</Button>
                    </div>
                  </BillingCard>
                </div>
              }</Show>
            </section>;
          }}</Show>
        }>{error => <BillingCard title={t("web.billing_v2.plan")}>
          <BillingNotice message={t(error() instanceof PlatformSessionError && ((error() as PlatformSessionError).status === 503 || (error() as PlatformSessionError).code === "plan_price_pending") ? "web.billing_v2.unavailable_plans" : message(error()))} onRetry={transient(error()) ? retryNow : undefined} />
        </BillingCard>}</Show>
        <div class="grid gap-6 lg:grid-cols-2 lg:items-start">
          <Show when={permitted("credits.read")}>
            <BillingCard title={t("web.billing_v2.balance")}>
              <Show when={fulfilled(value().balance)} fallback={<Show when={failed(value().balance)}>{error => sectionError(error())}</Show>}>{balance => <>
                <div class="grid grid-cols-3 gap-4">
                  <CreditFigure lead label={t("web.billing_v2.available")} value={`$${displayMoney(balance().available)}`} />
                  <For each={(["included", "gift", "purchased"] as const)}>{kind => <CreditFigure label={t(`web.billing_v2.${kind}`)} value={`$${displayMoney(balance()[kind])}`} />}</For>
                </div>
              </>}</Show>
                <Show when={permitted("credits.purchase") && fulfilled(value().catalog)}>{catalog => {
                  const packs = () => catalog().credit_packs.filter(pack => pack.sellable);
                  return <Show when={packs().length}><div class="grid gap-2 border-t border-border pt-4">
                    <For each={packs()}>{pack => <div class="flex flex-wrap items-center justify-between gap-3">
                      <span class="text-body text-neutral-700">{t("web.billing_v2.credit_pack", { amount: displayMoney(pack.credits) })}</span>
                      <Button variant="secondary" class="min-h-9 rounded-[10px]" disabled={busy()} onClick={() => void buy(pack.pack_id, catalog().catalog_version)}>{t("web.billing_v2.buy")}</Button>
                    </div>}</For>
                  </div></Show>;
                }}</Show>
            </BillingCard>
            <BillingCard title={t("web.billing_v2.transactions")}>
              <Show when={fulfilled(value().transactions)} fallback={<Show when={failed(value().transactions)}>{error => sectionError(error())}</Show>}>{page =>
                <PagedRows page initial={page()} load={props.api.transactions} />
              }</Show>
            </BillingCard>
          </Show>
        </div>
      </>}>
        <BillingNotice title={t("web.billing_v2.outage_title")} message={t("web.billing_v2.outage_body")} onRetry={retryNow} />
      </Show>
    </div>;
  };

  return <Show when={summary()} fallback={<div class="grid gap-6">
    <Show when={preparing()}><p role="status" class="m-0 text-body text-neutral-700">{t("web.billing_v2.checkout_preparing")}</p></Show>
    <Show when={failure()}><BillingNotice urgent message={t(failure())} /></Show>
    <Show when={settled()} fallback={<BillingLoading />}>
      <Show when={data()}>{value => pageView(value)}</Show>
    </Show>
  </div>}>
    <SettingsPanel>
      <Show when={props.summaryHref}>{href => <div><Button as="a" href={href()}>{t("settings.billing.change_plan")}</Button></div>}</Show>
      <Show when={preparing()}><p role="status">{t("web.billing_v2.checkout_preparing")}</p></Show>
      <Show when={failure()}><p role="alert">{t(failure())}</p></Show>
      <Show when={settled()} fallback={<p>{t("web.billing_v2.loading")}</p>}>
        <Show when={data()}>{value => <>
          <Show when={currentPlan(value()).id}>
            <SettingsSection title={t("web.billing_v2.current_plan", { plan: currentPlan(value()).label })} />
          </Show>
          <Show when={failed(value().organization)}>{error => <SettingsSection title={t("web.billing_v2.plan")}><p role="status">{t(message(error()))}</p></SettingsSection>}</Show>
          <Show when={failed(value().balance)}>{error => <SettingsSection title={t("web.billing_v2.balance")}><p role="status">{t(message(error()))}</p></SettingsSection>}</Show>
          <Show when={fulfilled(value().balance)}>{balance => <SettingsSection title={t("web.billing_v2.balance")}>
            <For each={(["available", "included", "gift", "purchased"] as const)}>{kind => <SettingsRow label={t(`web.billing_v2.${kind}`)}><span>{displayMoney(balance()[kind])}</span></SettingsRow>}</For>
          </SettingsSection>}</Show>
        </>}</Show>
      </Show>
    </SettingsPanel>
  </Show>;
}
