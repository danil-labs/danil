import { createSignal, For, type JSX, onCleanup, onMount, Show } from "solid-js";
import { Button } from "../../ui/src/Button";
import { Field, FieldNote } from "../../ui/src/Field";
import { Input } from "../../ui/src/Input";
import { df, nf } from "../../ui/src/lib/format";
import { t } from "../../ui/src/lib/i18n";
import { MenuSelect } from "../../ui/src/MenuSelect";
import { SettingsRow } from "../../ui/src/SettingsLayout";
import { Spinner } from "../../ui/src/Spinner";
import type { AgreementCode, AgreementTerms, billingV2 } from "../../platform-client/src/treasury";
import { agreementAttempt, agreementClosed, agreementCode, agreementEnd, agreementIsFree, agreementKey, agreementPrices } from "./agreement-code";
import { BillingCard, BillingLoading, BillingNotice, displayMoney, Eyebrow } from "./BillingPageView";
import { billingErrorMessage } from "./billing-v2-errors";
import { waitWithSignal } from "./billing-v2-return";
import { PlatformSessionError } from "./platform-session";
import { BUSINESS_SALES_EMAIL } from "./sales-contact";

type Api = Pick<ReturnType<typeof billingV2>, "agreementCode" | "redeemAgreement">;
type Account = { id: string; email: string };
/** Cuánto se espera a que la empresa recién creada se pueda abrir antes de decir que tarda. */
const OPENING_MS = 60_000;
const NAME_MAX = 80;
const statusOf = (error: unknown) => (error instanceof PlatformSessionError ? error.status : undefined);
const day = (iso: string) => df({ dateStyle: "long" }).format(new Date(iso));

/**
 * `/billing?agreement=1`: escribir el código de Enterprise, lo que incluye su convenio, el nombre de la empresa y
 * «Aceptar». No hay pago y el código no va en la dirección. Quien recarga o pierde la respuesta a la mitad retoma donde iba: el código dice si ya se aceptó y qué
 * empresa abrió, y repetir «Aceptar» lleva la misma llave.
 */
export default function EnterpriseCode(props: {
  api: Api;
  /** El código que se está canjeando, o `null` para pedirlo. */
  code: string | null;
  /** Empezar con otro código (`null`: volver a pedirlo). La página se abre de nuevo: puede tocarle a otra cuenta. */
  onCode: (code: string | null) => void;
  /** Las cuentas abiertas en este navegador y la que se está usando. */
  accounts: Account[];
  account?: string;
  onAccount: (id: string) => void;
  signIn: { href: string; onLogin: () => void };
  /** Deja elegida la empresa; falla mientras todavía no se puede abrir. */
  open: (organizationId: string) => Promise<void>;
  welcome: (organizationId: string) => JSX.Element;
}) {
  const [value, setValue] = createSignal<AgreementCode>();
  const [missing, setMissing] = createSignal(false);
  const [failure, setFailure] = createSignal("");
  const [name, setName] = createSignal((props.code && agreementAttempt()?.name) || "")
  const [typed, setTyped] = createSignal("");
  const [typedWrong, setTypedWrong] = createSignal(false);
  const [nameError, setNameError] = createSignal<"name_empty" | "name_signs">();
  const [busy, setBusy] = createSignal(false);
  /** La empresa que abrió este código: desde aquí ya no se acepta nada, solo se entra. */
  const [accepted, setAccepted] = createSignal<{ id: string; endsAt?: string | null }>();
  const [slow, setSlow] = createSignal(false);
  const [opened, setOpened] = createSignal<string>();
  const lifetime = new AbortController();
  onCleanup(() => lifetime.abort());

  async function read() {
    const next = await props.api.agreementCode(props.code!, AbortSignal.any([lifetime.signal, AbortSignal.timeout(15_000)]));
    setValue(next);
    return next;
  }
  async function enter(id: string, endsAt?: string | null) {
    setAccepted({ id, endsAt }); setSlow(false);
    const until = Date.now() + OPENING_MS;
    for (let wait = 1000; !lifetime.signal.aborted; wait = Math.min(wait * 2, 8000)) {
      try { await props.open(id); if (!lifetime.signal.aborted) setOpened(id); return; }
      catch { if (Date.now() + wait > until) { setSlow(true); return; } }
      await waitWithSignal(wait, lifetime.signal).catch(() => {});
    }
  }
  async function guarded(work: () => Promise<void>) {
    if (busy()) return;
    setBusy(true); setFailure("");
    try { await work(); }
    catch (error) {
      if (lifetime.signal.aborted) return;
      if (statusOf(error) === 404) setMissing(true);
      else setFailure(error instanceof DOMException ? "web.billing_v2.error_network" : billingErrorMessage(error));
    } finally { if (!lifetime.signal.aborted) setBusy(false); }
  }
  const load = () => guarded(async () => {
    const next = await read();
    if (next.state === "redeemed" && next.organization_id) await enter(next.organization_id, next.ends_at);
  });
  function accept(event: SubmitEvent) {
    event.preventDefault();
    const company = name().normalize("NFC").trim();
    if (!company) { setNameError("name_empty"); return; }
    if (/[\u0000-\u001f\u007f-\u009f<>]/u.test(company)) { setNameError("name_signs"); return; }
    void guarded(async () => {
      let done: Awaited<ReturnType<Api["redeemAgreement"]>>;
      try { done = await props.api.redeemAgreement(props.code!, company, agreementKey(company)); }
      catch (error) {
        // La respuesta se pudo perder con la empresa ya creada, o el código cambió con la página abierta: manda su estado.
        const now = [401, 429].includes(statusOf(error) ?? 0) ? null : await read().catch(again => { if (statusOf(again) === 404) throw again; return null; });
        if (now?.state === "redeemed" && now.organization_id) return enter(now.organization_id, now.ends_at);
        if (now && now.state !== "open") return;
        throw error;
      }
      await enter(done.organization_id, done.ends_at);
    });
  }
  function start(event: SubmitEvent) {
    event.preventDefault();
    const code = agreementCode(typed());
    if (!code) { setTypedWrong(true); return; }
    setBusy(true);
    props.onCode(code);
  }
  onMount(() => { if (props.code) void load(); });

  const closed = () => { const now = value(); return now && agreementClosed(now) ? now.state : undefined; };
  const current = () => props.accounts.find(item => item.id === props.account) ?? props.accounts[0];
  /** Toda acción principal de esta página es la de planes y facturación: `terminal`, `lg`. */
  const otherCode = (secondary?: boolean) => <Button size={secondary ? "sm" : "lg"} variant={secondary ? "secondary" : "terminal"} onClick={() => props.onCode(null)}>{t("web.agreement.other_code")}</Button>;
  const otherAccount = (size: "sm" | "lg" = "sm") => <Button as="a" variant="secondary" size={size} href={props.signIn.href} onClick={() => props.signIn.onLogin()}>{t("web.agreement.other_account")}</Button>;

  return <Show when={props.code} fallback={<>
    <header class="grid gap-3">
      <Eyebrow>{t("web.billing_v2.plan_enterprise")}</Eyebrow>
      <h1 class="m-0 text-3xl font-semibold tracking-tight text-neutral-950">{t("web.agreement.title")}</h1>
      <p class="m-0 text-lead leading-[1.55] text-neutral-700">{t("web.agreement.ask")}</p>
    </header>
    <BillingCard title={t("web.agreement.code_title")}>
      <form class="grid gap-4" onSubmit={start} noValidate>
        <Field label={t("web.agreement.code")} hint={t("web.agreement.code_hint")} error={typedWrong() ? t("web.agreement.code_wrong") : null}>{control =>
          <Input {...control} value={typed()} autocomplete="off" autocapitalize="characters" spellcheck={false} disabled={busy()} onInput={event => { setTyped(event.currentTarget.value); setTypedWrong(false); }} />
        }</Field>
        <div><Button type="submit" variant="terminal" size="lg" disabled={busy()}>{t("web.agreement.code_open")}</Button></div>
      </form>
      <Help />
    </BillingCard>
  </>}>
  <Show when={!opened()} fallback={props.welcome(opened()!)}>
    <Show when={!accepted()} fallback={<BillingCard title={t("web.agreement.accepted_title")}>
      <Show when={accepted()?.endsAt}>{end => <p class="m-0 text-body text-neutral-700">{t("web.agreement.accepted_until", { date: day(end()) })}</p>}</Show>
      <Show when={slow()} fallback={<p role="status" class="m-0 flex items-center gap-2.5 text-body text-neutral-700"><Spinner size={16} />{t("web.agreement.opening")}</p>}>
        <p role="status" class="m-0 text-body text-neutral-700">{t("web.agreement.slow")}</p>
        <div><Button variant="terminal" size="lg" onClick={() => void enter(accepted()!.id, accepted()!.endsAt)}>{t("web.agreement.enter")}</Button></div>
      </Show>
    </BillingCard>}>
      <Show when={!missing()} fallback={<BillingCard title={t("web.agreement.missing_title")}>
        <p role="status" class="m-0 text-body text-neutral-700">{t("web.agreement.missing")}</p>
        <Show when={current()}>{who => <p class="m-0 text-ui break-words text-neutral-500">{t("web.agreement.signed_in_as", { email: who().email })}</p>}</Show>
        <div class="flex flex-wrap gap-2">{otherCode()}{otherAccount("lg")}</div>
        <Help />
      </BillingCard>}>
        <Show when={value()} fallback={<Show when={busy()} fallback={<Show when={failure()}>{key => <><BillingNotice urgent message={t(key())} onRetry={load} manual /><div>{otherCode(true)}</div></>}</Show>}><BillingLoading /></Show>}>{now =>
          <Show when={!closed()} fallback={<BillingCard title={t(`web.agreement.${closed()}_title`)}>
            <p role="status" class="m-0 text-body text-neutral-700">{t(`web.agreement.${closed()}`)}</p>
            <div class="flex flex-wrap gap-2">{otherCode()}<Show when={closed() === "redeemed"}>{otherAccount("lg")}</Show></div>
            <Help />
          </BillingCard>}>
            <header class="grid gap-3">
              <Eyebrow>{t("web.billing_v2.plan_enterprise")}</Eyebrow>
              <h1 class="m-0 text-3xl font-semibold tracking-tight text-neutral-950">{t("web.agreement.title")}</h1>
              <p class="m-0 text-lead leading-[1.55] text-neutral-700">{t("web.agreement.lead", { date: day(now().code_expires_at) })}</p>
            </header>
            <BillingCard title={t("web.agreement.includes")}><Terms terms={now().agreement} /></BillingCard>
            <BillingCard title={t("web.agreement.company")}>
              <form class="grid gap-4" onSubmit={accept} noValidate>
                <Field label={t("web.agreement.name")} hint={t("web.agreement.name_hint")} error={nameError() ? t(`web.agreement.${nameError()}`) : null}>{control =>
                  <Input {...control} value={name()} maxLength={NAME_MAX} autocomplete="organization" disabled={busy()} onInput={event => { setName(event.currentTarget.value); setNameError(undefined); }} />
                }</Field>
                <div class="grid min-w-0 gap-1.5" role="group" aria-label={t("web.agreement.owner")}>
                  <span class="text-xs font-medium text-neutral-700">{t("web.agreement.owner")}</span>
                  <Show when={props.accounts.length > 1} fallback={<div class="flex min-w-0 flex-wrap items-center justify-between gap-2">
                    <span class="min-w-0 text-body wrap-anywhere text-neutral-950">{current()?.email}</span>{otherAccount()}
                  </div>}>
                    <MenuSelect label={t("web.agreement.owner")} value={current()?.id} disabled={busy()} onChange={props.onAccount}
                      options={props.accounts.map(item => ({ value: item.id, label: item.email }))}
                      other={{ label: t("web.agreement.other_account"), onSelect: () => { props.signIn.onLogin(); location.assign(props.signIn.href); } }} />
                  </Show>
                  <FieldNote hint={t("web.agreement.owner_hint")} />
                </div>
                <Show when={failure()}>{key => <BillingNotice urgent message={t(key())} />}</Show>
                <div>
                  <Button type="submit" variant="terminal" size="lg" disabled={busy()} data-agreement-accept=""><Show when={busy()}><Spinner size={14} /></Show>{t(busy() ? "web.agreement.accepting" : "web.agreement.accept")}</Button>
                </div>
              </form>
            </BillingCard>
          </Show>
        }</Show>
      </Show>
    </Show>
  </Show>
  </Show>;
}

/** Cada cosa que incluye el convenio, en su fila: cuánto y, debajo, qué significa. */
function Terms(props: { terms: AgreementTerms }) {
  const terms = () => props.terms;
  const months = (count: number) => t("web.agreement.months", { count });
  const credits = () => Number(BigInt(terms().monthly_credits_micro) / 1_000_000n);
  const memory = () => `${nf().format(Math.round(terms().machine.ram_mib / 1024))} GB`;
  /** El IVA se dice solo si el convenio lo dice. */
  const money = (amount: AgreementTerms["price"]) => {
    const price = t(`web.agreement.per_${amount.period}`, { amount: displayMoney(amount).replace(/\.00$/, "") });
    return amount.plus_tax ? t("web.agreement.plus_tax", { price }) : price;
  };
  /** «Gratis», «Gratis los primeros 3 meses» y, después, el precio que sigue. */
  const price = () => {
    const [first, then] = agreementPrices(terms());
    const cost = first.amount ? money(first.amount) : t("web.billing_v2.free_price");
    return then ? [t("web.agreement.first_months", { cost, months: months(first.months) }), t("web.agreement.then", { cost: then.amount ? money(then.amount) : t("web.billing_v2.free_price") })] : [cost];
  };
  return <div>
    <Row label={t("web.agreement.members")} value={nf().format(terms().members)} />
    <Row label={t("web.agreement.credits")} hint={t(credits() ? "web.agreement.credits_hint" : "web.agreement.credits_none_hint")} value={!credits() ? t("web.agreement.credits_none") : t("web.agreement.credits_value", { amount: nf().format(credits()) })} />
    <Show when={terms().machine.count > 0}>
      <Row label={t("web.agreement.machine")} hint={t("web.agreement.machine_hint")} value={terms().machine.count > 1 ? t("web.agreement.machines_value", { count: terms().machine.count, memory: memory() }) : t("web.agreement.machine_value", { memory: memory() })} />
      <Row label={t("web.agreement.disk")} value={`${nf().format(terms().machine.disk_gib)} GB`} />
    </Show>
    <Row label={t("web.agreement.duration")} hint={t("web.agreement.duration_hint", { date: df({ dateStyle: "long" }).format(agreementEnd(new Date(), terms().duration_months)) })} value={months(terms().duration_months)} />
    <Row label={t("web.agreement.price")} hint={agreementIsFree(terms()) ? undefined : t("web.agreement.price_hint")} value={<For each={price()}>{line => <span class="block">{line}</span>}</For>} />
    <SettingsRow label={t("web.agreement.end")} description={<>{t("web.agreement.end_hint")} <Contact /></>} />
  </div>;
}

const Contact = () => <a class="text-neutral-950 underline underline-offset-2" href={`mailto:${BUSINESS_SALES_EMAIL}`}>{BUSINESS_SALES_EMAIL}</a>;

/** La salida de quien llega con un código que ya no abre nada. */
const Help = () => <p class="m-0 text-ui text-neutral-500">{t("web.agreement.help")} <Contact /></p>;

function Row(props: { label: string; hint?: string; value: JSX.Element }) {
  return <SettingsRow class="flex-row items-center gap-4" label={props.label} description={props.hint}>
    <strong class="text-body font-semibold text-neutral-950 tabular-nums text-right">{props.value}</strong>
  </SettingsRow>;
}
