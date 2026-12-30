import { createSignal, Match, onCleanup, onMount, Show, Switch } from "solid-js";
import { t } from "../../../../ui/src/lib/i18n";
import { Button } from "../../../../ui/src/Button";
import { Input } from "../../../../ui/src/Input";
import { Spinner } from "../../../../ui/src/Spinner";
import { BillingCard, Eyebrow } from "../../../../session/src/BillingPageView";
import { cleanName, NAME_MAX, organizationPlan, validName, type WelcomeFailure } from "../model/plan-welcome";
import { classifyWelcomeFailure, createFirstWorkspace, inspectOrganizationWorkspace, nameOrganization, type PlanWelcomeApi, rememberWelcomeDestination, untilPropagated, welcomeAppHref } from "../queries/plan-welcome";

type Step = "loading" | "name" | "workspace" | "creating" | "done" | "failed";

/** La frase de cada fallo; un transitorio que llega aquí ya agotó sus reintentos silenciosos. */
const FAILURE_TEXT: Record<WelcomeFailure, string> = {
  transient: "web.plan_welcome.workspace_failed",
  persistent: "web.plan_welcome.workspace_failed",
  not_yet: "web.plan_welcome.workspace_soon",
  workspace_limit: "web.plan_welcome.workspace_limit",
  admin_required: "web.plan_welcome.workspace_admin",
};

/**
 * La bienvenida después de pagar, o al retomarla desde `/` (F1, F7 y F8 del onboarding web acordado con Mauricio,
 * 2026-12-01). Solo lo que falta, en dos pasos como mucho, y directo a la app:
 * 1. Team o Business (Business es una edición de Team): «¿Cómo se llama tu organización?» si sigue provisional.
 *    Pro conserva su organización personal y se lo salta.
 * 2. «Crea tu primer workspace» si la organización no tiene ninguno.
 * No pide GitHub ni cuentas de IA (se conectan después desde la app). Las esperas usan una carga neutra, sin hablar de
 * máquinas ni de preparar el entorno; la propagación transitoria se reintenta sola y un fallo que persiste ofrece
 * «Reintentar», que vuelve a leer antes de escribir para no crear dos veces.
 */
export default function PlanWelcome(props: {
  plan?: string;
  organizationId: string;
  /** La cuenta de la sesión: con el workspace conocido, la app abre directo esa organización. */
  accountId?: string;
  needsName: boolean;
  api: PlanWelcomeApi;
  app: string;
  desk: boolean;
  onNamed?: (name: string) => void;
  onLeave?: () => void;
}) {
  const lifetime = new AbortController();
  onCleanup(() => lifetime.abort());
  const [step, setStep] = createSignal<Step>(props.needsName ? "name" : "loading");
  const [orgName, setOrgName] = createSignal("");
  const [workspaceName, setWorkspaceName] = createSignal(t("onboarding.manual.default_name"));
  const [busy, setBusy] = createSignal(false);
  const [failure, setFailure] = createSignal<WelcomeFailure | null>(null);
  const [nameFailed, setNameFailed] = createSignal(false);
  /** Lo que «Reintentar» vuelve a correr desde `failed`, y si lo que falló fue leer la cuenta o crear el workspace. */
  let again: () => void = () => void check();
  const [reading, setReading] = createSignal(false);
  /** Un convenio aceptado: no hubo pago que confirmar. */
  const enterprise = () => props.plan === "enterprise";
  const team = () => organizationPlan(props.plan);
  const total = () => (props.needsName ? 2 : 1);
  const alive = () => !lifetime.signal.aborted;
  /** El workspace de la organización recién pagada, cuando ya se conoce. */
  const [known, setKnown] = createSignal<{ engine_workspace_id?: string | null } | null>(null);

  function fail(error: unknown, retry: () => void, read: boolean) {
    if (!alive()) return;
    setReading(read);
    const kind = classifyWelcomeFailure(error);
    setFailure(kind);
    again = retry;
    setStep(kind === "not_yet" ? "done" : "failed");
  }

  async function check() {
    setFailure(null);
    setStep("loading");
    try {
      // Sin lista (la ruta no responde o la membresía aún no llega) se ofrece crearlo: `POST` es idempotente.
      const seen = await untilPropagated(() => inspectOrganizationWorkspace(props.api, props.organizationId), lifetime.signal);
      if (!alive()) return;
      if (seen?.exists) { setKnown(seen.target); finish(); } else setStep("workspace");
    } catch (error) { fail(error, () => void check(), true); }
  }
  onMount(() => { if (!props.needsName) void check(); });

  async function saveName() {
    const name = cleanName(orgName());
    if (busy() || !validName(name)) return;
    setBusy(true); setNameFailed(false);
    try {
      if (await untilPropagated(() => nameOrganization(props.api, props.organizationId, name), lifetime.signal)) props.onNamed?.(name);
      if (alive()) void check();
    } catch { if (alive()) setNameFailed(true); }
    finally { if (alive()) setBusy(false); }
  }

  async function create() {
    const name = cleanName(workspaceName());
    if (busy() || !validName(name)) return;
    setBusy(true); setFailure(null); setStep("creating");
    try {
      // Un reintento tras un fallo ambiguo (la respuesta se perdió) no crea otro: primero se mira si ya existe.
      const seen = await untilPropagated(() => inspectOrganizationWorkspace(props.api, props.organizationId), lifetime.signal).catch(() => null);
      if (seen?.exists) setKnown(seen.target);
      else setKnown(await untilPropagated(() => createFirstWorkspace(props.api, props.organizationId, name), lifetime.signal));
      if (alive()) finish();
    } catch (error) { fail(error, () => setStep("workspace"), false); }
    finally { if (alive()) setBusy(false); }
  }

  const appHref = () => (props.desk ? "danil-notice://open" : welcomeAppHref(props.app, location.origin, props.organizationId, props.accountId, known()?.engine_workspace_id));
  const rememberDestination = () => { if (!props.desk) rememberWelcomeDestination(props.organizationId, props.accountId, known()?.engine_workspace_id); };

  /** Entra directo a la app; desde Desk se queda la tarjeta para volver (el protocolo no cambia esta pestaña). */
  function finish() {
    setStep("done");
    if (props.desk || failure()) return;
    rememberDestination();
    props.onLeave?.();
    location.assign(appHref());
  }

  const stepLabel = (n: number) => <Show when={total() > 1}><span class="text-ui text-neutral-500">{t("web.plan_welcome.step", { n, total: total() })}</span></Show>;
  const neutral = (label: string) => <div class="flex items-center gap-2.5 text-ui text-neutral-700" role="status" data-plan-welcome-loading=""><Spinner size={16} /><span>{label}</span></div>;
  const open = (primary: boolean) => <Button as="a" size="lg" variant={primary ? "terminal" : "secondary"} href={appHref()} onClick={() => { rememberDestination(); props.onLeave?.(); }} data-plan-welcome-open="">
    {t(props.desk ? "web.billing_v2.back_to_desk" : "web.plan_welcome.open_app")}
  </Button>;

  return <div class="mx-auto grid w-full max-w-xl gap-8" data-plan-welcome={step()}>
    <header class="grid gap-3">
      <Eyebrow>{t(enterprise() ? "web.plan_welcome.eyebrow_enterprise" : "web.plan_welcome.eyebrow")}</Eyebrow>
      <h1 class="m-0 text-[clamp(28px,3.6vw,40px)] leading-[1.08] font-semibold tracking-[-0.035em] text-neutral-950">
        {t(enterprise() ? "web.plan_welcome.title_enterprise" : team() ? "web.plan_welcome.title_team" : "web.plan_welcome.title_pro")}
      </h1>
    </header>

    <Switch>
      <Match when={step() === "loading"}>{neutral(t("web.plan_welcome.loading"))}</Match>
      <Match when={step() === "name"}>
        <BillingCard title={t("web.plan_welcome.name_title")} aside={stepLabel(1)}>
          <form class="grid gap-4" onSubmit={event => { event.preventDefault(); void saveName(); }}>
            <p class="m-0 text-body text-neutral-700">{t("web.plan_welcome.name_lead")}</p>
            <label class="grid gap-1.5">
              <span class="text-ui font-semibold">{t("web.billing_v2.org_name")}</span>
              <Input value={orgName()} maxLength={NAME_MAX} autocomplete="organization" disabled={busy()} onInput={event => setOrgName(event.currentTarget.value)} data-plan-welcome-org-name="" />
            </label>
            <Show when={nameFailed()}><p role="alert" class="m-0 text-ui text-error-strong">{t("web.plan_welcome.name_failed")}</p></Show>
            <div class="flex flex-wrap gap-2">
              <Button type="submit" variant="terminal" size="lg" disabled={busy() || !validName(orgName())}>
                <Show when={busy()} fallback={t("web.plan_welcome.continue")}><Spinner size={14} /></Show>
              </Button>
              <Button variant="ghost" size="lg" disabled={busy()} onClick={() => { setNameFailed(false); void check(); }}>{t("web.plan_welcome.later")}</Button>
            </div>
          </form>
        </BillingCard>
      </Match>
      <Match when={step() === "workspace"}>
        <BillingCard title={t("web.plan_welcome.workspace_title")} aside={stepLabel(total())}>
          <form class="grid gap-4" onSubmit={event => { event.preventDefault(); void create(); }}>
            <p class="m-0 text-body text-neutral-700">{t("web.plan_welcome.workspace_lead")}</p>
            <label class="grid gap-1.5">
              <span class="text-ui font-semibold">{t("onboarding.workspace.name")}</span>
              <Input value={workspaceName()} maxLength={NAME_MAX} onInput={event => setWorkspaceName(event.currentTarget.value)} data-plan-welcome-workspace-name="" />
            </label>
            <div class="flex flex-wrap gap-2">
              <Button type="submit" variant="terminal" size="lg" disabled={busy() || !validName(workspaceName())} data-plan-welcome-create="">{t("web.plan_welcome.enter")}</Button>
            </div>
          </form>
        </BillingCard>
      </Match>
      <Match when={step() === "creating"}>{neutral(t("web.plan_welcome.entering"))}</Match>
      <Match when={step() === "failed"}>
        <BillingCard title={t("web.plan_welcome.failed_title")}>
          <p role="alert" class="m-0 text-body text-neutral-700" data-plan-welcome-failure={failure() ?? ""}>{t(reading() && (failure() === "transient" || failure() === "persistent") ? "web.plan_welcome.check_failed" : FAILURE_TEXT[failure() ?? "persistent"])}</p>
          <div class="flex flex-wrap gap-2">
            <Show when={failure() === "transient" || failure() === "persistent"}>
              <Button variant="terminal" size="lg" onClick={() => again()} data-plan-welcome-retry="">{t("web.plan_welcome.retry")}</Button>
            </Show>
            {open(failure() !== "transient" && failure() !== "persistent")}
          </div>
        </BillingCard>
      </Match>
      <Match when={step() === "done"}>
        <Show when={props.desk || failure()} fallback={neutral(t("web.plan_welcome.entering"))}>
          <BillingCard title={t("web.plan_welcome.done_title")}>
            <Show when={failure()} fallback={<p class="m-0 text-body text-neutral-700">{t("web.plan_welcome.done_lead")}</p>}>
              {kind => <p role="status" class="m-0 text-body text-neutral-700">{t(FAILURE_TEXT[kind()])}</p>}
            </Show>
            <div class="flex flex-wrap gap-2">
              {open(true)}
              <Show when={props.desk}><Button as="a" variant="ghost" size="lg" href={new URL(props.app, location.origin).href} onClick={() => props.onLeave?.()}>{t("web.plan_welcome.open_app")}</Button></Show>
            </div>
            <Show when={props.desk}><p class="m-0 text-ui text-neutral-500">{t("web.billing_v2.desk_fallback")}</p></Show>
          </BillingCard>
        </Show>
      </Match>
    </Switch>
  </div>;
}
